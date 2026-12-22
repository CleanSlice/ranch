import {
  parseMcpOauthSecretKey,
  SUBJECT_NOT_YOURS,
} from '#/mcpServer/oauth/domain/mcpOauth.types';
import type { ISecretListData } from './secret.types';

/**
 * Names in an agent's secret store that belong to one person (RANCH-79, A23).
 *
 * A tool server a person signed in to is kept among the agent's secrets as
 * `mcpOauth:<server>:<person>`: their token, used when they talk to the
 * agent. The connect flow already lets only that person, or the Owner, make
 * one (`SUBJECT_NOT_YOURS`). The secret store took any name from whoever
 * manages the agent, so a manager could put their own token under a
 * colleague's name, or drop the colleague's. Managing an agent is not owning
 * what other people keep on it; since spec 049 a User manages agents too.
 *
 * So every write of a name asks here first: three console routes
 * (`secret.controller.ts`) and three tools (`secret.tool.ts`). The connect
 * flow's own writers (the callback, the sweep) go to the gateway directly and
 * have checked the person themselves.
 */

/** Whoever is writing, as the route or the tool proved them. */
export interface ISecretWriter {
  /** The Owner, or a party trusted to act as one: writes any name. */
  owner: boolean;
  /** The subjects that are this writer's own: their user id. Empty for none. */
  own: readonly string[];
}

/** What the routes answer with; the sentence is the connect flow's. */
export const PERSONAL_SECRET_CODE = 'SUBJECT_NOT_YOURS';

/**
 * The person a secret name belongs to, or null when it is nobody's: an
 * ordinary key, a connection shared by everybody who talks to the agent
 * (`mcpOauth:<server>`), or one made for the agent itself, whose subject is
 * the agent's own id.
 *
 * A name is read both whole and past its first slash. The AWS store takes a
 * name whole; the file store lists and accepts `<scope>/<key>` and writes the
 * part after the slash, so `agent-1/mcpOauth:srv:user-b` is the same entry as
 * `mcpOauth:srv:user-b`. Reading both forms whatever the provider keeps the
 * rule off the provider setting and errs on the person's side.
 */
export function personOfSecretName(
  name: string,
  agentId: string,
): string | null {
  const slash = name.indexOf('/');
  const forms = slash === -1 ? [name] : [name, name.slice(slash + 1)];
  for (const form of forms) {
    const subject = parseMcpOauthSecretKey(form)?.subject;
    if (subject && subject !== agentId) return subject;
  }
  return null;
}

/**
 * Why this writer may not write or delete this name, or null when they may.
 * Asked before the store is touched.
 */
export function personalSecretRefusal(
  name: string,
  agentId: string,
  writer: ISecretWriter,
): string | null {
  if (writer.owner) return null;
  const person = personOfSecretName(name, agentId);
  if (person === null || writer.own.includes(person)) return null;
  return (
    `The secret «${name}» is another person's connection. ` +
    `${SUBJECT_NOT_YOURS} Nothing was changed.`
  );
}

/** The same question for a whole new store: the first name that is refused. */
export function personalStoreRefusal(
  store: Record<string, string>,
  agentId: string,
  writer: ISecretWriter,
): string | null {
  for (const name of Object.keys(store)) {
    const refusal = personalSecretRefusal(name, agentId, writer);
    if (refusal) return refusal;
  }
  return null;
}

/**
 * What a replace by this writer has to carry over, so that leaving a name out
 * does not delete what they could not delete by name: other people's
 * connections as the store holds them now, keyed the way `replaceAll` takes
 * them. Nothing for the Owner, whose replace is the whole store as before.
 *
 * The file store's replace rewrites the one file named after the agent and
 * leaves every other scope alone, so only that file's entries are at stake
 * there, under their key without the scope.
 */
export function keptForOthers(
  existing: ISecretListData,
  agentId: string,
  writer: ISecretWriter,
): Record<string, string> {
  const kept: Record<string, string> = {};
  if (writer.owner) return kept;
  const scope = `${agentId}/`;
  for (const entry of existing.secrets) {
    let key = entry.name;
    if (existing.provider === 'file') {
      if (!key.startsWith(scope)) continue;
      key = key.slice(scope.length);
    }
    if (personalSecretRefusal(key, agentId, writer)) kept[key] = entry.value;
  }
  return kept;
}
