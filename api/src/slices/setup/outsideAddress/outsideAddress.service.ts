import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ISettingGateway } from '#/setting/domain/setting.gateway';
import { withLiveSettings } from '#/setting/domain/settingScope';
import {
  INTERNAL_HOSTS_GROUP,
  INTERNAL_HOSTS_NAME,
} from '#/setting/domain/internalHostsSetting';
import { isReleasedBuild } from '../releasedBuild';
import {
  OUTSIDE_ADDRESS_REFUSED,
  OutsideAddressRefused,
  checkOutsideAddressShape,
  internalHostOf,
  normalizeInternalHost,
  outsideFetch,
  parseInternalHosts,
  resolveOutsideAddress,
  type IOutsideAddressPolicy,
  type IOutsideFetchDeps,
  type IResolvedOutsideAddress,
  type OutsideFetchInit,
} from './outsideAddress';

/** For a spec: the run mode and the network, stated and stubbed. */
export interface IOutsideAddressOptions extends IOutsideFetchDeps {
  env?: { RANCH_VERSION?: string | undefined };
}

export const OUTSIDE_ADDRESS_OPTIONS = Symbol('OUTSIDE_ADDRESS_OPTIONS');

/** What a slice may add to a call of `fetch`. */
export type OutsideServiceFetchInit = OutsideFetchInit & {
  /**
   * Hosts that are this installation's own for this one call, beside the
   * Owner's list. Only for an address the API built itself from a value the
   * Owner or the environment set (this API's own public address), never
   * for one that came from a person's input or from a fetched document:
   * such a call is the API talking to itself, and it is not what the list
   * is for.
   */
  installationHosts?: readonly string[];
} & IOutsideCheckOptions;

export interface IOutsideCheckOptions {
  /**
   * Judge the address without the Owner's list. For an address a remote
   * document announced on behalf of a server that is itself public: the
   * list vouches for a host a person named, not for one a stranger's
   * document points at.
   */
  withoutList?: boolean;
}

/**
 * `announced` for the many addresses one document names, with the list
 * read once: a sitemap of a thousand pages is one reading, not a thousand.
 */
export interface IAnnouncedJudge {
  /** How this address is judged: what `announced` answers for it. */
  of(announced: string): { withoutList: boolean };
  /** What `assertSaveable` would refuse it with under that judgement. */
  shapeRefusal(announced: string): OutsideAddressRefused | null;
}

/** How long a contributor waits for the list to be seeded before it reads. */
const SEED_WAIT_MS = 20_000;

/** The policy the seed judges a candidate by: nothing allowed yet. */
const STRICT: IOutsideAddressPolicy = {
  internalHosts: [],
  runFromSource: false,
};

/**
 * The outside-address rule as the slices use it (RANCH-79): the pure check
 * of `outsideAddress.ts` with this installation's policy, which is the
 * Owner's internal host list and whether the process is a released build.
 *
 * - `assertSaveable` when an address is stored: what can be told without
 *   the network.
 * - `assertCallable` right before a call this service does not make itself
 *   (a child process, a library that opens its own connection).
 * - `fetch` for every call it can make: checked, pinned to the checked
 *   address, a redirect handed back or followed under the same rule.
 *
 * All three throw `OutsideAddressRefused`; `outsideAddressRefusal` turns
 * one into the 400 a route answers with.
 *
 * The list is read at every check, live: it is an Owner-only setting, so
 * the value the Owner approved and the live one are the same row, and a
 * host the Owner adds is in force for the next call.
 */
@Injectable()
export class OutsideAddressService {
  private readonly logger = new Logger(OutsideAddressService.name);
  private readonly options: IOutsideAddressOptions;
  private seeded!: () => void;
  private readonly seededOnce = new Promise<void>((resolve) => {
    this.seeded = resolve;
  });

  constructor(
    private readonly settings: ISettingGateway,
    @Optional()
    @Inject(OUTSIDE_ADDRESS_OPTIONS)
    options?: IOutsideAddressOptions | null,
  ) {
    this.options = options ?? {};
  }

  /** Whether this process is a run from source: no baked version. */
  runFromSource(): boolean {
    return !isReleasedBuild(this.options.env ?? process.env);
  }

  /** The Owner's list as it stands now; empty when it cannot be read. */
  async internalHosts(): Promise<string[]> {
    try {
      const row = await withLiveSettings(() =>
        this.settings.findByKey(INTERNAL_HOSTS_GROUP, INTERNAL_HOSTS_NAME),
      );
      return parseInternalHosts(row?.value);
    } catch (e) {
      // Fail closed: without the list nothing private is allowed.
      this.logger.warn(
        'The internal host list could not be read; no internal host is allowed for this call: ' +
          (e instanceof Error ? e.constructor.name : 'unknown error'),
      );
      return [];
    }
  }

  async policy(): Promise<IOutsideAddressPolicy> {
    return {
      internalHosts: await this.internalHosts(),
      runFromSource: this.runFromSource(),
    };
  }

  private async policyFor(
    options: IOutsideCheckOptions = {},
  ): Promise<IOutsideAddressPolicy> {
    return options.withoutList
      ? { internalHosts: [], runFromSource: this.runFromSource() }
      : this.policy();
  }

  /** Save time: scheme, credentials and the host as typed. No network. */
  async assertSaveable(
    raw: string,
    options: IOutsideCheckOptions = {},
  ): Promise<URL> {
    return checkOutsideAddressShape(raw, await this.policyFor(options)).url;
  }

  /** Whether the host of this address is on the Owner's list. */
  async isListed(raw: string): Promise<boolean> {
    return listedUnder(raw, await this.policy());
  }

  /**
   * How an address read out of a fetched document is judged: an agent
   * card's interface, an endpoint a metadata document announces, an entry
   * of a sitemap. The Owner's list says which hosts inside the installation
   * a person here may name. It says nothing about what a document served
   * by somebody else names, so such an address is judged without the list.
   *
   * One exception: the address the person did type (`source`) is itself a
   * listed host, and the announced address is on that same host (scheme,
   * host and port). A listed host speaking of itself is still the host the
   * Owner listed; a listed host naming another listed host is not.
   *
   * Pass the answer to `assertSaveable`, `assertCallable` and `fetch`
   * alike, so the check and the request are made under one judgement.
   */
  async announced(
    source: string | null | undefined,
    announced: string,
  ): Promise<{ withoutList: boolean }> {
    const own =
      Boolean(source) &&
      sameOrigin(source as string, announced) &&
      (await this.isListed(source as string));
    return { withoutList: !own };
  }

  /**
   * `announced` for every address of one document. The list is read here,
   * once, and the answers are given from that reading.
   */
  async judgeOf(source: string | null | undefined): Promise<IAnnouncedJudge> {
    const policy = await this.policy();
    const strict: IOutsideAddressPolicy = {
      internalHosts: [],
      runFromSource: policy.runFromSource,
    };
    const listed = Boolean(source) && listedUnder(source as string, policy);
    const own = (announced: string): boolean =>
      listed && sameOrigin(source as string, announced);
    return {
      of: (announced) => ({ withoutList: !own(announced) }),
      shapeRefusal: (announced) => {
        try {
          checkOutsideAddressShape(announced, own(announced) ? policy : strict);
          return null;
        } catch (e) {
          if (e instanceof OutsideAddressRefused) return e;
          throw e;
        }
      },
    };
  }

  /** The refusal `assertSaveable` would throw, or null. For a report. */
  async shapeRefusal(
    raw: string,
    policy?: IOutsideAddressPolicy,
  ): Promise<OutsideAddressRefused | null> {
    try {
      checkOutsideAddressShape(raw, policy ?? (await this.policy()));
      return null;
    } catch (e) {
      if (e instanceof OutsideAddressRefused) return e;
      throw e;
    }
  }

  /**
   * Call time, for a call made by something else: the shape and every
   * address the name resolves to. What follows resolves again, so use
   * `fetch` wherever the request can be made here.
   */
  async assertCallable(
    raw: string,
    options: IOutsideCheckOptions = {},
  ): Promise<URL> {
    return (await this.resolveCallable(raw, options)).url;
  }

  /**
   * `assertCallable`, with the addresses that passed: for a caller that
   * can tell what makes the call to connect to them and to nothing else
   * (`git`, through its own setting).
   */
  async resolveCallable(
    raw: string,
    options: IOutsideCheckOptions = {},
  ): Promise<IResolvedOutsideAddress> {
    try {
      return await resolveOutsideAddress(
        raw,
        await this.policyFor(options),
        this.options.lookup,
      );
    } catch (e) {
      throw this.noted(e);
    }
  }

  /**
   * `fetch` under the rule. Call-compatible with the global one for an
   * address and its init, so a function that takes a fetch takes this.
   */
  readonly fetch = async (
    input: string | URL,
    init: OutsideServiceFetchInit = {},
  ): Promise<Response> => {
    try {
      const { installationHosts, withoutList, ...rest } = init;
      const policy = await this.policyFor({ withoutList });
      const own = (installationHosts ?? [])
        .map((host) => normalizeInternalHost(host))
        .filter((host): host is string => host !== null);
      const held = own.length
        ? { ...policy, internalHosts: [...policy.internalHosts, ...own] }
        : policy;
      return await outsideFetch(input, rest, held, {
        lookup: this.options.lookup,
        transport: this.options.transport,
      });
    } catch (e) {
      throw this.noted(e);
    }
  };

  /** `fetch`, typed as the global one for a parameter that asks for it. */
  asFetch(extras: Pick<OutsideFetchInit, 'maxRedirects' | 'maxBytes'> = {}) {
    return ((input: string | URL | Request, init?: RequestInit) => {
      if (typeof input !== 'string' && !(input instanceof URL)) {
        return Promise.reject(
          new TypeError('An outside request is made to an address'),
        );
      }
      return this.fetch(input, { ...(init as OutsideFetchInit), ...extras });
    }) as typeof fetch;
  }

  /**
   * Writes the list once, when there is no row: the hosts of `candidates`
   * (addresses from the environment and from rows the API itself owns,
   * never from a setting a person can write) that the rule would refuse as
   * they are. A list that exists is the Owner's and is never touched.
   * Returns what it wrote; null when it wrote nothing.
   */
  async seedInternalHosts(
    candidates: ReadonlyArray<string | null | undefined>,
  ): Promise<string[] | null> {
    try {
      const existing = await withLiveSettings(() =>
        this.settings.findByKey(INTERNAL_HOSTS_GROUP, INTERNAL_HOSTS_NAME),
      );
      if (existing) return null;
      const hosts = new Set<string>();
      for (const candidate of candidates) {
        if (!candidate) continue;
        const host = internalHostOf(candidate);
        if (host && !(await this.passesAsPublic(candidate))) hosts.add(host);
      }
      if (hosts.size === 0) return null;
      const list = [...hosts].sort();
      await this.settings.upsert(INTERNAL_HOSTS_GROUP, INTERNAL_HOSTS_NAME, {
        valueType: 'json',
        value: list,
      });
      this.logger.log(
        `Seeded the internal host list with ${list.length} host${list.length === 1 ? '' : 's'} of this installation: ${list.join(', ')}`,
      );
      return list;
    } catch (e) {
      this.logger.warn(
        'The internal host list could not be seeded: ' +
          (e instanceof Error ? e.constructor.name : 'unknown error'),
      );
      return null;
    } finally {
      this.seeded();
    }
  }

  /**
   * Resolves once the seed has run (or after a wait, if nothing seeds): a
   * check of stored rows reads the list after it, not before.
   */
  whenSeeded(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SEED_WAIT_MS);
      timer.unref?.();
    });
    return Promise.race([this.seededOnce, waited]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  /** Whether an address needs no entry: public https, as far as is known. */
  private async passesAsPublic(raw: string): Promise<boolean> {
    try {
      await resolveOutsideAddress(raw, STRICT, this.options.lookup);
      return true;
    } catch (e) {
      if (!(e instanceof OutsideAddressRefused)) return true;
      // A lookup that failed says nothing about where the host is.
      return e.logDetail === 'lookup_failed';
    }
  }

  /** The log line that tells a failed lookup from an inside answer. */
  private noted(e: unknown): unknown {
    if (e instanceof OutsideAddressRefused) {
      this.logger.warn(
        `Outside address refused: host=${e.host || '-'} reason=${e.reason}` +
          (e.logDetail ? ` detail=${e.logDetail}` : ''),
      );
    }
    return e;
  }
}

/** Whether the host of this address is on the list of this policy. */
function listedUnder(raw: string, policy: IOutsideAddressPolicy): boolean {
  try {
    return checkOutsideAddressShape(raw, policy).internal;
  } catch {
    return false;
  }
}

/** Same scheme, host and port. Never true for an address without them. */
function sameOrigin(a: string, b: string): boolean {
  try {
    const one = new URL(a).origin;
    return one !== 'null' && one === new URL(b).origin;
  } catch {
    return false;
  }
}

/** The 400 of a refused address: the sentence, its code and its reason. */
export function outsideAddressRefusal(
  e: OutsideAddressRefused,
  prefix = '',
): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    code: OUTSIDE_ADDRESS_REFUSED,
    reason: e.reason,
    message: `${prefix}${e.message}`,
  });
}

/**
 * A service that stands in for the real one in a spec: a stated policy, a
 * table of names and no network.
 */
export function outsideAddressServiceFor(
  policy: Partial<IOutsideAddressPolicy>,
  deps: IOutsideFetchDeps = {},
): OutsideAddressService {
  const settings = {
    findByKey: () =>
      Promise.resolve(
        policy.internalHosts
          ? {
              id: 'internal-hosts',
              group: INTERNAL_HOSTS_GROUP,
              name: INTERNAL_HOSTS_NAME,
              valueType: 'json' as const,
              value: [...policy.internalHosts],
              updatedAt: new Date(0),
            }
          : null,
      ),
  } as unknown as ISettingGateway;
  return new OutsideAddressService(settings, {
    env: policy.runFromSource ? {} : { RANCH_VERSION: '0.0.0-spec' },
    lookup:
      deps.lookup ?? ((host) => Promise.reject(new Error(`ENOTFOUND ${host}`))),
    transport:
      deps.transport ??
      (() => Promise.reject(new Error('no transport in this spec'))),
  });
}
