import { Injectable, Logger } from '@nestjs/common';
import { SIGNING_SECRET_ADVISED_LENGTH } from './signingSecret';

/**
 * What a start report can say, and the sentence the Owner reads for it
 * (RANCH-79). A kind is added here by the change that contributes it: the
 * key is what code passes to `StartReportService.add`, the sentence is the
 * whole of what is said, and the line's name says about which thing.
 */
export const START_REPORT_KINDS = {
  api_key_admin_scope_not_owner:
    'An API key with an administrator scope (admin or embed:mint-admin) was not issued by the Owner. It keeps working as before; such a key is now issued by the Owner only. The Owner revokes it on the API keys page or through revoke_api_key with the id named here, and issues a new one where it is still needed',
  api_key_issuer_refused_today:
    'An API key was issued by an account that would be refused one today: it is gone, disabled, below Admin, or does not reach every agent. The key keeps working and is not held to the agents of that account. The Owner revokes it on the API keys page or through revoke_api_key with the id named here, and issues a new one where it is still needed',
  integration_owner_not_operator:
    'A connected integration account is not used by any agent: the account that connected it is gone, disabled or below Admin. An Owner or Admin connects the service again; the Owner removes this one, with its stored credential, through delete_integration_account and the id named here',
  short_signing_secret: `The signing secret is shorter than ${SIGNING_SECRET_ADVISED_LENGTH} characters; the API starts, and a generated one (openssl rand -hex 32) is advised`,
  template_id_not_one_segment:
    "A template is stored under an id that holds a path separator; nothing is read, written or copied into an agent through this id any more. What was written through it earlier lies inside the template named by the first part of the id and is still copied into that template's agents: look at that template's files and delete what does not belong there. Then delete this row and install the template again under a plain id",
  template_file_on_secret_store:
    "A template holds a file on a path that is a secret store in an agent's workspace (its secrets, channel settings or saved browser sessions); it is no longer copied into agents. Upload the template's files again without it",
  template_stored_credential:
    'A template still holds a credential that its manifest or its repository address spelled out. Nobody is given it when the template is read any more, but everybody who could read the template before could read it, and it is still in the stored template. Replace the credential where it was issued, then install the template again with a $secret:NAME reference in its place, which stores it without the credential. This is said at every start until then',
} as const;

export type StartReportKindTypes = keyof typeof START_REPORT_KINDS;

/** A name is one line of this many characters at most. */
export const START_REPORT_NAME_MAX = 200;

export interface IStartReportLine {
  kind: StartReportKindTypes;
  /** Which thing: a setting's name, a row's name or id. Never its value. */
  name: string;
  /** The sentence of the kind. */
  text: string;
}

export interface IStartReport {
  /** When this process started, ISO 8601. */
  startedAt: string;
  lines: IStartReportLine[];
}

/**
 * What this start found that the Owner should know and that did not stop it
 * (RANCH-79).
 *
 * A start refuses for very little, because a refused start is an outage for
 * an installation that upgrades. Everything else a start check finds is said
 * here instead: once in the log when the API is up, and to the Owner on
 * `GET /start-report` and through `get_start_report`.
 *
 * A line is a kind and a name: which rule, about which thing. There is no
 * field for a value, the name is cut to one short line, and the sentence
 * comes from `START_REPORT_KINDS`, so a contributor cannot put a secret or a
 * stored address into the log by reporting it.
 *
 * Contributing: inject this service (the module is global), add the kind to
 * `START_REPORT_KINDS`, and call `add(kind, name)` from `onModuleInit` or
 * `onApplicationBootstrap`. `main.ts` logs the report after `listen`, when
 * every such hook has run. A line that arrives later is logged on its own.
 * In memory, for this process: the next start makes its own report.
 */
@Injectable()
export class StartReportService {
  private readonly logger = new Logger('StartReport');
  private readonly startedAt = new Date();
  private readonly lines: IStartReportLine[] = [];
  private logged = false;

  /**
   * Never throws: a report line must not be what stops a start. An unknown
   * kind or an empty name is left out with a warning.
   */
  add(kind: StartReportKindTypes, name: string): void {
    const text: string | undefined = START_REPORT_KINDS[kind];
    const cleaned = String(name ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, START_REPORT_NAME_MAX);
    if (!text || !cleaned) {
      this.logger.warn(
        'A start report line was left out: unknown kind or empty name.',
      );
      return;
    }
    if (this.lines.some((l) => l.kind === kind && l.name === cleaned)) return;
    const line: IStartReportLine = { kind, name: cleaned, text };
    this.lines.push(line);
    if (this.logged) {
      this.logger.warn(
        `Start report, added after start: ${line.text}: ${line.name}`,
      );
    }
  }

  read(): IStartReport {
    return {
      startedAt: this.startedAt.toISOString(),
      lines: this.lines.map((line) => ({ ...line })),
    };
  }

  /** Writes the report to the log, the first time it is called. */
  logAtStart(): void {
    if (this.logged) return;
    this.logged = true;
    if (this.lines.length === 0) {
      this.logger.log('Start report: nothing to report.');
      return;
    }
    const count = this.lines.length;
    this.logger.warn(`Start report: ${count} line${count === 1 ? '' : 's'}.`);
    for (const line of this.lines) {
      this.logger.warn(`- ${line.text}: ${line.name}`);
    }
  }
}
