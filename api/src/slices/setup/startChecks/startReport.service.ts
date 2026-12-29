import { Injectable, Logger } from '@nestjs/common';
import { quotedRemoteText } from '../remoteText';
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
  channel_check_stand_in_in_force:
    'CHANNEL_CHECK_TELEGRAM_API is honoured in this run from source: a messenger bot’s token is checked with a stand-in on this machine in place of Telegram, so a token Telegram would refuse can be saved here. A released build does not honour the variable',
  channel_check_stand_in_not_honoured:
    'CHANNEL_CHECK_TELEGRAM_API is set and not honoured: a messenger bot’s token is checked with Telegram itself. The variable is read only by a run from source, and only when it names this machine (localhost, 127.0.0.0/8 or ::1). Take the variable out of the API’s environment',
  cluster_certificate_check_off:
    'KUBE_INSECURE is on in this run from source: the API does not check the certificate of the cluster it hands its credential to. A released build does not honour the variable; a cluster with a certificate authority of its own is given it through NODE_EXTRA_CA_CERTS or the kubeconfig',
  cluster_certificate_setting_retired:
    'A stored setting that used to switch off the check of the cluster API’s certificate is set to true, and nothing reads it any more: a released build always checks the certificate. If pod status, logs or knowledge instances now fail on it, the cluster’s certificate authority is given through NODE_EXTRA_CA_CERTS. The Owner removes the row through delete_setting with the group and name here, which also ends this line',
  cluster_certificate_switch_not_honoured:
    'KUBE_INSECURE is set, and a released build does not honour it: the certificate of the cluster API is checked. A cluster with a certificate authority of its own is given it through NODE_EXTRA_CA_CERTS, which the deploy recipes point at the service account’s ca.crt. Take the variable out of the API’s environment',
  hub_key_alone:
    'A runtime calls the API with the hub key alone, without its agent’s own token: which agent it is, and for whom it acts, is taken on its word. It keeps working as before, and a later release refuses it. Before upgrading to that release, deploy the agent named here again on a runtime that sends its own token; the release notes name the version. A line that names a route and no agent is a route that asks for none, called the same way',
  integration_owner_not_operator:
    'A connected integration account is not used by any agent: the account that connected it is gone, disabled or below Admin. An Owner or Admin connects the service again; the Owner removes this one, with its stored credential, through delete_integration_account and the id named here',
  peer_address_refused:
    'An outside agent connected as a colleague has a card or an interface address the outside-address rule does not accept: not https, credentials in the address, or a host inside this installation that the internal host list does not cover. Questions to it are refused until the address passes. It is connected again by an address that does; or, if the host named here is this installation’s own, the Owner adds it under Settings → Internal hosts',
  peer_switch_removed:
    'A2A_ALLOW_PRIVATE_PEERS is set, and nothing reads it any more: an outside agent on a private address or over plain http is refused unless the Owner lists its host under Settings → Internal hosts. Take the variable out of the API’s environment',
  short_signing_secret: `The signing secret is shorter than ${SIGNING_SECRET_ADVISED_LENGTH} characters; the API starts, and a generated one (openssl rand -hex 32) is advised`,
  stored_secret_does_not_open:
    'Stored secrets of the kind named here are in the sealed form, and the key of this installation does not open them in the rows they are in: they were changed in the database, or copied there from another row. Reading one is refused, so what uses it fails. Enter the value again where it is set, which stores it sealed for its own row. The name is the column and how many rows',
  stored_secret_looks_sealed:
    'Stored secrets of the kind named here begin with the characters a sealed value begins with ("enc:v"), in an installation that never sealed anything: they were saved before that form was refused, or written into the database directly. They are read and used as the text they are, and nothing is wrong unless one was copied from a sealed installation, where it is not the secret but its sealed form. Enter the real value again where it is set. Setting RANCH_SECRETS_KEY later seals them as that text. The name is the column and how many values',
  stored_secret_not_sealed:
    'Stored secrets of the kind named here are kept in the database in a readable form, because no RANCH_SECRETS_KEY is set: whoever reads the database, or a backup of it, reads them. The API works as before. To seal them, set RANCH_SECRETS_KEY (32 random bytes in base64: openssl rand -base64 32) and restart the API; keep a copy of the key where the database backup is not, because sealed values cannot be read without it (docs/operations/sealed-secrets.md). The name is the column and how many values it holds',
  template_id_not_one_segment:
    "A template is stored under an id that holds a path separator; nothing is read, written or copied into an agent through this id any more. What was written through it earlier lies inside the template named by the first part of the id and is still copied into that template's agents: look at that template's files and delete what does not belong there. Then delete this row and install the template again under a plain id",
  template_file_on_secret_store:
    "A template holds a file on a path that is a secret store in an agent's workspace (its secrets, channel settings or saved browser sessions); it is no longer copied into agents. Upload the template's files again without it",
  template_stored_credential:
    'A template still holds a credential that its manifest or its repository address spelled out. Nobody is given it when the template is read any more, but everybody who could read the template before could read it, and it is still in the stored template. Replace the credential where it was issued, then install the template again with a $secret:NAME reference in its place, which stores it without the credential. This is said at every start until then',
  tool_server_address_refused:
    'A registered tool server has an address the outside-address rule does not accept: not https, credentials in the address, or a host inside this installation that is not on the internal host list. It is still handed to its agents as before; the API itself does not probe it or run its sign-in, and its address can only be changed to one that passes. If the host named here is this installation’s own, the Owner adds it under Settings → Internal hosts',
  tools_hidden_from_agents:
    'A setting hides tools from every agent of this installation, the Ranch assistant included: a built-in tool server had been switched off before Knowledge and Documents became part of the Ranch server, and its tools stayed off. The name is the setting and the tools it hides. The Owner changes the list; an empty one hides nothing',
} as const;

export type StartReportKindTypes = keyof typeof START_REPORT_KINDS;

/** A name is one line of this many characters at most. */
export const START_REPORT_NAME_MAX = 200;

/**
 * The name of a line about a thing that also carries a name somebody else
 * gave it: the name on a fetched card, a row's name out of a template's
 * manifest. `facts` is what this installation knows itself (an id, a
 * host) and leads; the given name follows, quoted, short and on one line
 * (`quotedRemoteText`). It is left out whole when the line has no room for
 * it, so the cut of a line never falls inside the facts because of a name.
 */
export function startReportName(facts: string, givenName: unknown): string {
  const quoted = quotedRemoteText(givenName);
  if (!quoted) return facts;
  const named = `${facts}, ${quoted}`;
  return named.length <= START_REPORT_NAME_MAX ? named : facts;
}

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
 * A name leads with what the installation knows itself. Text somebody
 * outside wrote (a card's name, a manifest's) goes through
 * `startReportName`, which puts it last, quoted and short.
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
