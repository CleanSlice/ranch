import type { ILlmCredentialData } from '#/llm/domain/llm.types';

/**
 * Why a template cannot carry this model (RANCH-64), or null when it can.
 *
 * The credential must exist and be able to chat: an agent runs a
 * conversation on it. Its status is not checked here, a credential that is
 * failing today may be fixed tomorrow; the agent creation skips one that is
 * not active (`pickTemplateModel`). Every operator may read every credential
 * (`GET /llms`, `list_llms`), so there is no credential an operator could
 * name and not see; the key itself is never part of this.
 *
 * `undefined` (not given) and `null` (cleared) need no check.
 */
export async function templateModelRefusal(
  llms: { findById(id: string): Promise<ILlmCredentialData | null> },
  llmCredentialId: string | null | undefined,
): Promise<string | null> {
  if (llmCredentialId === undefined || llmCredentialId === null) return null;
  const credential = await llms.findById(llmCredentialId);
  if (!credential) {
    return `LLM credential ${llmCredentialId} not found — pick one from the LLM credentials.`;
  }
  if (!credential.supportsChat) {
    return `LLM credential ${llmCredentialId} cannot chat, so an agent cannot run on it.`;
  }
  return null;
}
