import {
  envAsRead,
  runtimeServersAsRead,
  type IEnvEntryAsRead,
} from '#/setup/writeOnly';
import type { IAgentEnvVar } from './workflow.types';

/**
 * The env vars of an agent pod whose value a person or a tool may read
 * (CLEAN-275). Default-deny: a name `buildAgentEnv` adds is withheld until
 * it is filed here, so a credential added tomorrow is never shown by
 * accident. `writeOnly.census.spec.ts` fails on a name that is in neither
 * this list nor `AGENT_ENV_WITHHELD`.
 */
export const AGENT_ENV_SHOWN: ReadonlySet<string> = new Set([
  'AGENT_ID',
  'AGENT_NAME',
  // The agent's own row config, which the same reader sees on the agent.
  'AGENT_CONFIG_B64',
  'BRIDLE_URL',
  'BRIDLE_AGENT_ID',
  'S3_BUCKET',
  'S3_PREFIX',
  'S3_ENDPOINT',
  'AWS_REGION',
  'SECRET_PROVIDER',
  'AWS_SECRET_PREFIX',
  'LLM_PROVIDER',
  'LLM_MODEL',
  'LLM_FALLBACK_MODEL',
  'LLM_AUX_PROVIDER',
  'LLM_AUX_MODEL',
  'LLM_AUX_FALLBACK_MODEL',
  'RANCH_ADMIN',
  'LOG_LEVEL',
  'RANCH_AGENT_OWNER_ID',
  'RANCH_API_URL',
  'TELEGRAM_BOT_NAME',
  'TELEGRAM_BOT_ADMIN_IDS',
]);

/**
 * The names whose value is a stored secret or carries one. Listed for the
 * census and the reader; withholding does not depend on it.
 */
export const AGENT_ENV_WITHHELD: ReadonlySet<string> = new Set([
  'BRIDLE_API_KEY',
  // The id of an AWS key pair is half of the credential; the settings
  // catalogue files it as secret too.
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'BRAVE_API_KEY',
  'LLM_API_KEY',
  'LLM_AUX_API_KEY',
  // Minted at deploy for the pod; the preview is built with an empty one.
  'RANCH_API_TOKEN',
  'TELEGRAM_BOT_TOKEN',
]);

/**
 * The env preview as it may leave the API: values of the names above,
 * every other value withheld, and `MCP_SERVERS_B64` shown without the
 * servers' credentials (`runtimeServersAsRead`).
 */
export function agentEnvAsRead(
  env: readonly IAgentEnvVar[],
): IEnvEntryAsRead[] {
  return envAsRead(env, AGENT_ENV_SHOWN, {
    MCP_SERVERS_B64: runtimeServersAsRead,
  });
}
