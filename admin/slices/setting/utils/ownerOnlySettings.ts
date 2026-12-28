// The settings only the Owner writes, as this console shows them (RANCH-79).
//
// The rule is the API's: `api/src/slices/setting/domain/ownerOnlySettings.ts`
// refuses the write for anybody else, with a sentence that says why. This
// list only decides what the console offers, so that an Admin is not handed a
// field whose save will be refused: the field is shown, with its value, and
// cannot be changed. `ownerOnlySettings.test.ts` reads the API's table and
// fails when the two lists stop matching.
//
// Kept free of imports so the test can load it without Nuxt.

const OWNER_ROLE = 'Owner';

/** Whole groups: `rancher` keeps the Ranch assistant's template in step. */
export const OWNER_ONLY_SETTING_GROUPS: readonly string[] = ['rancher'];

/** Single keys, `group.name`, in the order of the API's table. */
export const OWNER_ONLY_SETTING_KEYS: readonly string[] = [
  'agent_defaults.image',
  'agent_defaults.hidden_tools',
  'auth.registration_enabled',
  'auth.signup_agent_access',
  'infrastructure.argo_url',
  'infrastructure.api_public_url',
  'infrastructure.agents_namespace',
  'infrastructure.lightrag_url',
  'knowledge.url',
  'integrations.bridle_url',
  'integrations.ranch_api_url',
  'integrations.s3_endpoint',
  'integrations.s3_endpoint_agent',
  'integrations.s3_bucket',
  'integrations.aws_region',
  'integrations.secret_provider',
  'integrations.aws_secret_prefix',
  'integrations.aws_access_key_id',
  'integrations.aws_secret_access_key',
  'knowledge.s3_bucket',
  'growth.posthog_host',
  'security.internal_hosts',
  'infrastructure.kube_skip_tls_verify',
];

/** Beside the label of a field the viewer cannot change. */
export const OWNER_ONLY_MARK = 'Owner only';

/** Under a form that has such fields. */
export const OWNER_ONLY_SETTINGS_TEXT =
  'The settings marked “Owner only” decide where stored secrets and files are sent. Only the Owner can change them.';

/** Under the self-registration switch. */
export const OWNER_ONLY_REGISTRATION_TEXT =
  'Whether anyone can create an account here is the Owner’s decision. Only the Owner can change this setting.';

/** Under the internal host list. */
export const OWNER_ONLY_INTERNAL_HOSTS_TEXT =
  'Which hosts inside the network Ranch may call is the Owner’s decision. Only the Owner can change this list.';

/** In the storage step of setup. */
export const OWNER_ONLY_STORAGE_TEXT =
  'Where agents keep their files is set by the Owner. Ask the Owner to finish this step.';

export function isOwnerOnlySetting(group: string, name: string): boolean {
  const g = group.trim().toLowerCase();
  if (OWNER_ONLY_SETTING_GROUPS.includes(g)) return true;
  return OWNER_ONLY_SETTING_KEYS.includes(`${g}.${name.trim().toLowerCase()}`);
}

/**
 * Whether the field is shown locked: the setting is the Owner's and the
 * viewer is somebody else. An unknown role is somebody else.
 */
export function settingLockedFor(
  viewerRole: string | null | undefined,
  group: string,
  name: string,
): boolean {
  return viewerRole !== OWNER_ROLE && isOwnerOnlySetting(group, name);
}
