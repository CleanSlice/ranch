import {
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { callerAgentId } from '#/mcp/tooling';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { quotedRemoteText } from '#/setup/remoteText';
import {
  StartReportService,
  startReportName,
  type StartReportKindTypes,
} from '#/setup/startChecks/startReport.service';
import { ActingPartyService } from '#/user/auth/domain/actingParty.service';
import type { IAuthTokenPayload } from '#/user/auth/domain/auth.types';
import { OWNER_CLIENT_ID, clientIdOfAccount } from '../domain/chatIdentity';

/**
 * Who a runtime is, on every surface the hub key opens (RANCH-79, A8).
 *
 * The hub key (`BRIDLE_API_KEY`) is one value for the whole installation
 * and is in every agent's pod. It proves "one of this installation's
 * runtimes" and nothing about which one. Until this, a caller with the key
 * was whatever agent the request named, acting for whatever person it
 * named. Every pod also holds its agent's own token (`RANCH_API_TOKEN`,
 * signed for `agent:<id>` at each deploy), and sent it on none of these
 * surfaces.
 *
 * One check, called by the REST guard beside this file and by the
 * `/ws/agent` handshake, so the rule is the same on a route and on the
 * socket. It lands in two steps, with a release of the runtime between
 * them:
 *
 * **Step A (this code).** The key is still asked of every caller. Beside
 * it:
 *  - the agent's own token, when it is there and checks out, decides who
 *    the agent is. A path, body, query or handshake that names another
 *    agent is refused, and so is the token of an agent that is gone;
 *  - the key alone still passes for the agent the call names, as before,
 *    because that is all the runtimes running today send. Each such agent
 *    is one line in the start report and one line in the log, so that
 *    somebody can see who step B will stop;
 *  - a token that does not check out (expired, another secret, not an
 *    agent's) proves nothing and decides nothing: the call is let in on the
 *    key alone, as before, and reported under its own kind.
 *
 * **Step B (a later pull request).** The key alone establishes no agent and
 * no person. It is switched on in exactly one place: `onKeyAlone` below.
 *
 * A person is another matter, and never comes from the key: see
 * `personFor`.
 */

/** The header a runtime sends the hub key in. Node lower-cases names. */
export const HUB_KEY_HEADER = 'x-bridle-api-key';

/**
 * The header a runtime sends a person's acting token in, on the routes that
 * act for a person: the token the hub gave it with that person's message
 * (`ActingPartyService.mint`), unchanged. The same token it already puts in
 * a tool call's `_meta["ranch/actor"]`.
 */
export const ACTING_TOKEN_HEADER = 'x-ranch-acting-token';

export const AGENT_SERVICE_CODES = {
  AgentNotYours: 'AGENT_NOT_YOURS',
  AgentGone: 'AGENT_GONE',
  AgentTokenRefused: 'AGENT_TOKEN_REFUSED',
  PersonNotProven: 'PERSON_NOT_PROVEN',
} as const;

const AGENT_NOT_YOURS =
  'This call names another agent than the one its token belongs to. A runtime acts for its own agent only.';
const AGENT_GONE = 'This token belongs to an agent that no longer exists.';
const AGENT_TOKEN_REFUSED =
  'The agent token sent with this call did not check out: it has expired, was signed with another signing secret, or is not an agent’s own token. Deploy the agent again from Ranch, which issues it a new token.';
const PERSON_WITHOUT_PROOF =
  'This call is made for a person and carries no proof of them. A runtime sends the acting token it was given with the person’s message; a turn nobody signed in for has none, and cannot do this.';
const ACTING_TOKEN_REFUSED =
  'The acting token sent with this call does not prove a person for this agent: it has expired, was issued for another agent, or its session has ended. The person sends a new message and the call is made again.';
const PERSON_NOT_THE_PROVEN_ONE =
  'This call names another person than its acting token proves. A runtime acts for the person who sent the message, and for nobody else.';

/**
 * How many distinct names the key-alone lines may carry in one run of the
 * API. With the key alone the agent's id is whatever the caller wrote, so a
 * caller could otherwise write a new one on every request and fill the
 * report and the log. An installation has far fewer agents than this; past
 * it, one last line says that there were more.
 */
export const HUB_KEY_ALONE_NAMES_MAX = 500;

export type AgentServiceProofTypes = 'token' | 'key';

/** What the check found out about the caller of one request or socket. */
export interface IAgentServiceCaller {
  /**
   * The agent the call is made by. With the agent's own token: the token's
   * subject. With the key alone: what the call named, on its word, and null
   * when it named none.
   */
  agentId: string | null;
  /** What says so. */
  proof: AgentServiceProofTypes;
  /** The agent's own token, checked. Absent with the key alone. */
  bearer?: IAuthTokenPayload;
}

export interface IAgentServicePresented {
  /** The hub key as presented. */
  key: unknown;
  /** The agent's own token as presented, without `Bearer`. */
  token?: unknown;
  /**
   * Every place the call names an agent in: the path, the body, the query,
   * the handshake. Nothing is skipped: one place that names another agent
   * refuses the call.
   */
  named: readonly unknown[];
  /** Which surface, for the report line of a call that names no agent. */
  surface: string;
}

const REQUEST_PROPERTY = 'ranchAgentService';

/** What `AgentServiceGuard` found out about the caller of this request. */
export function agentServiceCallerOf(
  req: Request,
): IAgentServiceCaller | undefined {
  return (req as unknown as Record<string, unknown>)[REQUEST_PROPERTY] as
    | IAgentServiceCaller
    | undefined;
}

/** Not enumerable: it does not travel when a request is spread or logged. */
export function setAgentServiceCaller(
  req: Request,
  caller: IAgentServiceCaller,
): void {
  Object.defineProperty(req, REQUEST_PROPERTY, {
    value: caller,
    enumerable: false,
    configurable: true,
    writable: true,
  });
}

/** One header's value; a repeated header counts as its first. */
export function headerOf(req: Request, name: string): string | undefined {
  const value = req.headers?.[name];
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first ? first : undefined;
}

/** The token of `Authorization: Bearer <token>`, when that is what it is. */
export function bearerOf(authorization: unknown): string | undefined {
  if (typeof authorization !== 'string') return undefined;
  const [scheme, token] = authorization.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : undefined;
}

/** The values of `named` that say anything, a repeated one flattened. */
function statedNames(named: readonly unknown[]): unknown[] {
  return named
    .flatMap((value) => (Array.isArray(value) ? (value as unknown[]) : [value]))
    .filter((value) => value !== undefined && value !== null && value !== '');
}

@Injectable()
export class AgentServiceCheck {
  private readonly logger = new Logger(AgentServiceCheck.name);
  /** Kind and name of every key-alone line already reported in this run. */
  private readonly reported = new Set<string>();

  constructor(
    private readonly config: ConfigService,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly startReport: StartReportService,
    private readonly acting: ActingPartyService,
  ) {}

  /**
   * Who is calling. Throws 401 without the hub key, 403 when the agent's own
   * token is there and the call names another agent. No waiting in it: the
   * handshake of a socket registers the agent before anything else can
   * arrive on that socket. `confirm` is the half that reads the database.
   */
  admit(presented: IAgentServicePresented): IAgentServiceCaller {
    const expected = this.config.get<string>('BRIDLE_API_KEY');
    if (!expected || presented.key !== expected) {
      // The words every caller of these routes has always been answered.
      throw new UnauthorizedException('Invalid bridle api key');
    }

    const named = statedNames(presented.named);
    const bearer = this.ownTokenOf(presented.token);
    if (bearer) {
      const agentId = callerAgentId({ user: bearer } as unknown as Request);
      if (agentId) {
        if (named.some((name) => name !== agentId)) {
          this.logger.warn(
            `Refused: the token of agent ${agentId} on a call that names another agent (${presented.surface})`,
          );
          throw new ForbiddenException({
            code: AGENT_SERVICE_CODES.AgentNotYours,
            message: AGENT_NOT_YOURS,
          });
        }
        return { agentId, proof: 'token', bearer };
      }
    }

    // A caller that presents a token is judged by it. One that does not
    // check out is refused, never let in on the key instead: that would be
    // a way down, open to whoever holds the key and adds any string. No
    // released runtime sends a token here, so nothing running meets this.
    if (
      presented.token !== undefined &&
      presented.token !== null &&
      presented.token !== ''
    ) {
      this.logger.warn(
        `Refused: a token that is not a usable agent token, beside the hub key (${presented.surface})`,
      );
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        code: AGENT_SERVICE_CODES.AgentTokenRefused,
        message: AGENT_TOKEN_REFUSED,
      });
    }

    const first = named.find((name) => typeof name === 'string');
    return this.onKeyAlone(
      typeof first === 'string' ? first : null,
      presented.surface,
    );
  }

  /**
   * The key and nothing else that checks out.
   *
   * STEP B IS SWITCHED ON HERE, and nowhere else (RANCH-79, A8; task T178):
   * replace the body with a 401 that says the runtime must send its agent's
   * own token, and the key alone establishes no agent and no person on any
   * route behind `AgentServiceGuard` or on the agent socket. `personFor`
   * then never sees a caller on the key alone, and its first branch goes
   * with this one. The cleanup route keeps `BridleApiKeyGuard`: it names no
   * agent and no person, and is all the key still opens.
   *
   * Not before the lines this writes have been silent on the installations
   * that are running: they name every agent that would stop.
   */
  private onKeyAlone(
    named: string | null,
    surface: string,
  ): IAgentServiceCaller {
    this.report('hub_key_alone', named, surface);
    return { agentId: named, proof: 'key' };
  }

  /**
   * That the agent of a checked token is still there (the token outlives
   * its agent by up to a year, and cannot be taken back). Throws 401 when
   * it is gone. Nothing to ask for a caller on the key alone.
   *
   * When the row cannot be read the call is let in: the key was presented,
   * and that alone still passes in step A, so a database that stumbles
   * must not make this stricter than the door beside it.
   */
  async confirm(caller: IAgentServiceCaller): Promise<void> {
    if (caller.proof !== 'token' || !caller.agentId) return;
    let found: { id: string } | null;
    try {
      found = await this.prisma.agent.findUnique({
        where: { id: caller.agentId },
        select: { id: true },
      });
    } catch (e) {
      this.logger.warn(
        `Could not check that agent ${caller.agentId} still exists; let in on its token and the key: ${e instanceof Error ? e.message : String(e)}`,
      );
      return;
    }
    if (found) return;
    this.logger.warn(
      `Refused: the token of agent ${caller.agentId}, which no longer exists`,
    );
    throw new UnauthorizedException({
      code: AGENT_SERVICE_CODES.AgentGone,
      message: AGENT_GONE,
    });
  }

  /**
   * The person a runtime's call is made for, as the id the stored thing is
   * kept under. Throws 403 `PERSON_NOT_PROVEN`.
   *
   * A person is proven by an acting token and by nothing else: the token
   * the hub mints with each message of a signed-in person, for one agent
   * and one console session, which the runtime carries unchanged
   * (`ACTING_TOKEN_HEADER`). An id in the body is what a caller wrote.
   *
   * With the agent's own token:
   *  - an acting token that proves a person for this agent: `claimed` must
   *    be that person. In either form of their id, because browser profiles
   *    and saved sign-ins made through a runtime are kept under the chat
   *    sender's id (`admin` for the Owner, the account id for anybody
   *    else), and the Owner's console keeps theirs under the account id.
   *    The form that was sent is the one that is used, so nothing stored
   *    is orphaned;
   *  - an acting token that proves nobody here is refused;
   *  - no acting token: refused where the call cannot be made without a
   *    person (`required`: a browser session). Where a name will do (whose
   *    saved sign-in to a tool server: a share visitor and a messenger
   *    sender have one too, and no account), a name passes as before, and
   *    an id that is an account's, or the Owner's chat id, is refused: it
   *    says "this person", and nothing proves it.
   *
   * With the key alone: `claimed`, on the caller's word, as before. That
   * goes with step B (`onKeyAlone`).
   */
  async personFor(
    caller: IAgentServiceCaller,
    stated: { claimed: string; actingToken?: string; required: boolean },
  ): Promise<string> {
    if (caller.proof !== 'token' || !caller.bearer) return stated.claimed;

    if (stated.actingToken) {
      const party = await this.acting.resolve(caller.bearer, {
        kind: 'person',
        token: stated.actingToken,
      });
      if (party.kind !== 'person') {
        // `resolve` has logged which of the reasons it was.
        throw this.personNotProven(ACTING_TOKEN_REFUSED);
      }
      const own = [
        party.userId,
        clientIdOfAccount({ id: party.userId, role: party.role }),
      ];
      if (!own.includes(stated.claimed)) {
        this.logger.warn(
          `Refused: agent ${caller.agentId} named another person than the acting token of user ${party.userId} proves`,
        );
        throw this.personNotProven(PERSON_NOT_THE_PROVEN_ONE);
      }
      return stated.claimed;
    }

    if (stated.required || (await this.isPersonId(stated.claimed))) {
      this.logger.warn(
        `Refused: agent ${caller.agentId} named a person without an acting token`,
      );
      throw this.personNotProven(PERSON_WITHOUT_PROOF);
    }
    return stated.claimed;
  }

  /**
   * `personFor` on a route behind `AgentServiceGuard`: the caller is the
   * one the guard left on the request, the acting token is read from its
   * header. A request the guard never saw has no caller and is refused:
   * a route that asks this without the guard in front of it is a mistake,
   * and must not pass for one on the key alone.
   */
  personOfRequest(
    req: Request,
    stated: { claimed: string; required: boolean },
  ): Promise<string> {
    const caller = agentServiceCallerOf(req);
    if (!caller) {
      return Promise.reject(
        new UnauthorizedException('Invalid bridle api key'),
      );
    }
    return this.personFor(caller, {
      ...stated,
      actingToken: headerOf(req, ACTING_TOKEN_HEADER),
    });
  }

  private personNotProven(message: string): ForbiddenException {
    return new ForbiddenException({
      code: AGENT_SERVICE_CODES.PersonNotProven,
      message,
    });
  }

  /**
   * Whether `id` says "this person": the Owner's chat id, or the id of an
   * account, whatever its state. A lookup that fails counts as a person:
   * nobody is taken for a channel name on a guess.
   */
  private async isPersonId(id: string): Promise<boolean> {
    if (id === OWNER_CLIENT_ID) return true;
    try {
      const account = await this.prisma.user.findUnique({
        where: { id },
        select: { id: true },
      });
      return account !== null;
    } catch {
      return true;
    }
  }

  /**
   * The checked payload of an agent's own token, or null for anything
   * else: nothing presented, a token that does not verify, and every other
   * kind of token the API signs (a person's, an embed, acting, hand-over or
   * purpose token), which all carry a `typ`, a `scope` or another subject.
   */
  private ownTokenOf(token: unknown): IAuthTokenPayload | null {
    if (typeof token !== 'string' || !token) return null;
    let payload: IAuthTokenPayload & { scope?: unknown };
    try {
      payload = this.jwt.verify<IAuthTokenPayload & { scope?: unknown }>(token);
    } catch {
      return null;
    }
    if (typeof payload !== 'object' || payload === null) return null;
    if (payload.typ !== undefined || payload.scope !== undefined) return null;
    if (payload.aud !== undefined) return null;
    return callerAgentId({ user: payload } as unknown as Request)
      ? payload
      : null;
  }

  /**
   * One line in the start report for this agent (or, for a call that names
   * none, for this route), the first time it is seen in this run. The
   * report writes each of its lines to the log once, which is the log line:
   * nothing here is written per request.
   */
  private report(
    kind: StartReportKindTypes,
    named: string | null,
    surface: string,
  ): void {
    const key = `${kind}\n${named ?? `\n${surface}`}`;
    if (this.reported.has(key)) return;
    if (this.reported.size >= HUB_KEY_ALONE_NAMES_MAX) {
      // The same name every time, so the report keeps one such line.
      this.startReport.add(
        'hub_key_alone',
        `more callers than the ${HUB_KEY_ALONE_NAMES_MAX} listed here`,
      );
      return;
    }
    this.reported.add(key);
    if (named === null) {
      this.startReport.add(kind, `no agent named, ${surface}`);
      return;
    }
    void this.nameOf(named).then((name) => this.startReport.add(kind, name));
  }

  /**
   * How a report line names an agent the caller named. An id that is an
   * agent's leads, with the agent's name after it. Anything else is text
   * somebody wrote: quoted, on one line, cut short. Never throws.
   */
  private async nameOf(agentId: string): Promise<string> {
    try {
      const agent = await this.prisma.agent.findUnique({
        where: { id: agentId },
        select: { id: true, name: true },
      });
      if (agent) return startReportName(`agent ${agent.id}`, agent.name);
      return `an id that is no agent’s, ${quotedRemoteText(agentId)}`;
    } catch {
      return `agent ${quotedRemoteText(agentId)}`;
    }
  }
}
