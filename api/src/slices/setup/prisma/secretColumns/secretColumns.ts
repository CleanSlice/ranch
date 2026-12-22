import { createHash } from 'crypto';
import type { ISealBinding } from './secretEnvelope';

/**
 * The columns that hold a stored secret (RANCH-79, K3).
 *
 * One table, read by everything that touches a sealed value: the client
 * extension (seals on the way in, opens on the way out), the start pass
 * (seals what is there, reports what is not sealed), the decrypt script
 * and the census spec, which reads every `.prisma` file and fails on a
 * column that looks like a credential and is not filed.
 *
 * A column goes here when the API has to read the secret back: to hand it
 * to a provider, a tool server, a pod, a peer. A secret the API only checks
 * is stored as a one-way hash instead and needs no entry.
 *
 * Adding a column: add the entry, and the next start with a key seals what
 * the column already holds. A sealed column cannot be searched: `where`,
 * `orderBy` and raw SQL see the sealed form, which is different for every
 * row. A lookup by the secret itself needs a hash column (`hashColumn`).
 */
export interface ISecretColumn {
  model: string;
  column: string;
  /**
   * What the Owner reads in the start report when the column is not
   * sealed. A kind of thing, never a value.
   */
  kind: string;
  /**
   * A nullable text column of the same model that holds the SHA-256 of the
   * value, for the one lookup by equality the sealed column cannot serve.
   * Written with the value on every write through the client, whether or
   * not a key is set, and filled for older rows by the start pass.
   */
  hashColumn?: string;
  /**
   * The columns of the same model that name the row: required text columns
   * the caller gives on create and nothing changes afterwards. A value of
   * a column that has them is sealed to its row and opens in no other row,
   * so a write of it must say which row it is for, and a read of it must
   * read these columns with it.
   *
   * Absent where a row has no such name: its id is made by the database
   * client while the row is created, after the value had to be sealed. A
   * sealed value of such a column opens in any row of that same column and
   * in no other column. To move one, somebody must already write the
   * database directly, and what they gain is a credential in another row
   * of the same kind, which no route or tool shows back (setup/writeOnly).
   */
  row?: readonly string[];
}

export const SECRET_COLUMNS: readonly ISecretColumn[] = [
  // Not bound to the row: the id is a uuid made on create.
  {
    model: 'LlmCredential',
    column: 'apiKey',
    kind: 'the key of a model credential',
  },
  // Not bound to the row: the id is a uuid made on create, and the name,
  // which the caller does give, can be changed.
  {
    model: 'McpServer',
    column: 'authValue',
    kind: 'the credential of a tool server',
  },
  {
    model: 'McpOauthState',
    column: 'codeVerifier',
    kind: 'the proof of a tool server sign-in under way',
    row: ['state'],
  },
  // Every value, not only those of settings the catalogue marks secret: a
  // setting the catalogue does not know is withheld as a secret anyway, and
  // what a key is filed as can change after its value was stored.
  {
    model: 'Setting',
    column: 'value',
    kind: 'the value of a setting',
    row: ['group', 'name'],
  },
  {
    model: 'AssistantSettingPin',
    column: 'value',
    kind: "the value of a setting kept for the Ranch assistant until the Owner's approval",
    row: ['group', 'name'],
  },
  // Not bound to the row, both: the id is a uuid made on create.
  {
    model: 'AgentPeer',
    column: 'token',
    kind: 'the credential a colleague agent calls with',
    hashColumn: 'tokenHash',
  },
  {
    model: 'AgentPeer',
    column: 'outboundToken',
    kind: 'the credential presented to an outside agent',
  },
  {
    model: 'AgentEventDestination',
    column: 'webhookUrl',
    kind: 'the webhook address of the notification channel',
    row: ['id'],
  },
  {
    model: 'AgentEventDestination',
    column: 'botToken',
    kind: 'the bot token of the notification channel',
    row: ['id'],
  },
];

/**
 * The place a value of this column belongs to in one row: what it is sealed
 * for and what it opens for. Null when the column is bound to its row and
 * `row` does not hold, as text, every column that names it. One function,
 * so that the client extension, the start pass and the decrypt script
 * cannot disagree.
 */
export function secretBinding(
  entry: ISecretColumn,
  row: Record<string, unknown>,
): ISealBinding | null {
  const column = secretColumnName(entry);
  if (!entry.row) return { column };
  const names: string[] = [];
  for (const field of entry.row) {
    const value = row[field];
    if (typeof value !== 'string') return null;
    names.push(value);
  }
  return { column, row: names };
}

/**
 * Stored on purpose in a form the database shows, each with why. The census
 * spec holds this list against the schema.
 */
export const STORED_NOT_SEALED: readonly { column: string; why: string }[] = [
  {
    column: 'AgentShareLink.token',
    why:
      'A share link is shown: the console shows its owner the same link every ' +
      'time the panel is opened, the token is the link, and it is looked up ' +
      'by equality on every visit. Whoever reads it reaches what any visitor ' +
      'of the link reaches, and Revoke ends it.',
  },
  {
    column: 'Template.manifestJson',
    why:
      'A template is stored without the credentials its manifest spelled ' +
      'out: the write path puts a reference in their place (RANCH-79, ' +
      'manifestAsRead). A row stored before that is named at every start ' +
      'until the template is installed again (template_stored_credential).',
  },
  {
    column: 'Template.sourceUrl',
    why:
      'A repository address is stored without the credential it carried, ' +
      'by the same write path as the manifest, and a row from before is ' +
      'named at every start in the same report line.',
  },
];

export function secretColumnName(entry: ISecretColumn): string {
  return `${entry.model}.${entry.column}`;
}

/**
 * SHA-256 of a secret, hex: what a hash column holds. Unsalted on purpose:
 * the lookup needs the same digest for the same value, and the values it is
 * taken of are 32 random bytes, which no table of guesses covers.
 */
export function secretValueHash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** The sealed columns of each model, by model name. */
export function secretColumnsByModel(
  columns: readonly ISecretColumn[] = SECRET_COLUMNS,
): Map<string, ISecretColumn[]> {
  const byModel = new Map<string, ISecretColumn[]>();
  for (const entry of columns) {
    byModel.set(entry.model, [...(byModel.get(entry.model) ?? []), entry]);
  }
  return byModel;
}
