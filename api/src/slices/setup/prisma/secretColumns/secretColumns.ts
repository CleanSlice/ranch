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
}

export const SECRET_COLUMNS: readonly ISecretColumn[] = [
  {
    model: 'LlmCredential',
    column: 'apiKey',
    kind: 'the key of a model credential',
  },
  {
    model: 'McpServer',
    column: 'authValue',
    kind: 'the credential of a tool server',
  },
  {
    model: 'McpOauthState',
    column: 'codeVerifier',
    kind: 'the proof of a tool server sign-in under way',
  },
  // Every value, not only those of settings the catalogue marks secret: an
  // update carries no group or name to tell them apart by, a setting the
  // catalogue does not know is withheld as a secret anyway, and what a key
  // is filed as can change after its value was stored.
  {
    model: 'Setting',
    column: 'value',
    kind: 'the value of a setting',
  },
  {
    model: 'AssistantSettingPin',
    column: 'value',
    kind: "the value of a setting kept for the Ranch assistant until the Owner's approval",
  },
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
  },
  {
    model: 'AgentEventDestination',
    column: 'botToken',
    kind: 'the bot token of the notification channel',
  },
];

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
