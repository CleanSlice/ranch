/**
 * Settings only the Owner writes (CLEAN-271, RANCH-79). One table: a group or
 * a key, why it is the Owner's, and the code a route answers with. The
 * route and both settings tools ask `ownerOnlySettingRefusal`, so a row here
 * is the whole change on every surface.
 *
 * What the assistant is built from (CLEAN-271).
 * The `rancher` group holds the bookkeeping of the Ranch assistant's
 * template: the hash of the source it was last seeded from
 * (`rancher.seeded_hash`, `RancherService.syncTemplateIfChanged`). Whoever
 * rewrites or deletes that row makes the next API start wipe the template's
 * files and seed them again from the image, over whatever the Owner had put
 * there. That is a change to what the assistant is built from, made without
 * touching the template, so the group is the Owner's. No console page offers
 * it and nothing else lives in it.
 * `agent_defaults.image` is read in one place: `RancherService.ensureTemplate`
 * takes it as the image of the Rancher template when the Owner generates
 * that template. Whoever sets it beforehand chooses the code the assistant
 * will run. Nothing else reads the key (an ordinary template names its own
 * image), so it is the Owner's too.
 *
 * Who may sign up (RANCH-79).
 * `auth.registration_enabled` opens the public register page. An Admin the
 * Owner limited to some agents could switch it on and sign up a second
 * account, which starts with no lists and so reaches the agents hidden from
 * the first. Whether strangers may make accounts here is the Owner's.
 *
 * Where stored secrets are sent (RANCH-79).
 * A stored secret is write-only for everybody (CLEAN-275), but the API and
 * the pods send it where these keys say: the address a manifest with every
 * key of an agent is posted to, the address this API takes for its own, the
 * hub and API addresses a pod presents its keys to, the store workspaces
 * and secret files are written to, the service the knowledge key goes to.
 * Whoever chooses the destination reads the secret, so choosing it is the
 * Owner's. The Ranch assistant was already kept on the values the Owner
 * approved (CLEAN-271); this closes the same door for every other agent.
 * A destination is not always an address: the key pair names the account
 * the storage and the secret store belong to, a bucket names the store,
 * and the switch that turns certificate checking off decides whether the
 * cluster the API talks to is the real one.
 *
 * Which inside addresses the API calls (RANCH-79).
 * `security.internal_hosts` is the one stored exception to the
 * outside-address rule: a host named there is called over plain http and
 * on a private address, with whatever credential is stored for it. Naming
 * a host is choosing a destination inside the network, so the list is
 * filed with the destinations (`internalHostsSetting.ts`).
 *
 * What stays an Admin's in `integrations`, `infrastructure` and
 * `knowledge`: the GitHub account and token, the hub key and the knowledge
 * service's key (what is presented, not where), the workflow provider, the
 * installation's label, and the knowledge switches and model choices.
 * `infrastructure.reins_bucket` is not here because nothing reads it
 * (`getReinsBucket` has no caller); `ownerOnlySettings.spec.ts` fails the
 * day something does. See "What the assistant is built from" in
 * docs/agent-tools.md.
 */
export const OwnerOnlySettingCodes = {
  /** Part of what the Ranch assistant is built from. */
  AssistantBuiltFrom: 'ASSISTANT_BUILT_FROM',
  /** Opens or closes self-registration. */
  Registration: 'REGISTRATION_OWNER_ONLY',
  /** Names where stored secrets, manifests or people are sent. */
  Destination: 'DESTINATION_OWNER_ONLY',
} as const;

export type OwnerOnlySettingCodeTypes =
  (typeof OwnerOnlySettingCodes)[keyof typeof OwnerOnlySettingCodes];

interface IOwnerOnlyEntry {
  code: OwnerOnlySettingCodeTypes;
  /** What the key decides, to follow its name in the refusal. */
  reason: string;
}

/** A refusal as a route answers it: the sentence and its code. */
export interface IOwnerOnlySetting {
  code: OwnerOnlySettingCodeTypes;
  message: string;
}

export const OWNER_ONLY_SETTING_GROUPS: readonly string[] = ['rancher'];

/** Single keys, `group.name`, outside those groups. */
const OWNER_ONLY_ENTRIES: Readonly<Record<string, IOwnerOnlyEntry>> = {
  'agent_defaults.image': {
    code: OwnerOnlySettingCodes.AssistantBuiltFrom,
    reason: 'decides what the Ranch assistant is built from',
  },
  // What a built-in tool server that was switched off left behind
  // (RANCH-120). Those rows were the Owner's to switch (CLEAN-271), and the
  // list decides which tools the assistant is offered too.
  'agent_defaults.hidden_tools': {
    code: OwnerOnlySettingCodes.AssistantBuiltFrom,
    reason:
      'decides which tools every agent is offered, the Ranch assistant ' +
      'included',
  },
  'auth.registration_enabled': {
    code: OwnerOnlySettingCodes.Registration,
    reason: 'decides whether anyone can create an account on this installation',
  },
  'auth.signup_agent_access': {
    code: OwnerOnlySettingCodes.Registration,
    reason:
      'decides which agents a stranger who signs up reaches, which an Admin ' +
      'limited to some agents could use to reach the others',
  },
  // ── Where stored secrets are sent ──────────────────────────
  'infrastructure.argo_url': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is the address every agent’s manifest is posted to, with the keys ' +
      'that agent runs on',
  },
  'infrastructure.api_public_url': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is the address this installation takes for its own when one agent ' +
      'calls another and when a sign-in returns',
  },
  'infrastructure.agents_namespace': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is the namespace agents are started in, each with the keys it runs on',
  },
  // The two addresses of one service: the Knowledge page's key, and the
  // fallback the infrastructure config reads when that one is not set.
  'infrastructure.lightrag_url': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is the address the knowledge service’s key and every question to a ' +
      'knowledge base are sent to',
  },
  'knowledge.url': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is the address the knowledge service’s key and every question to a ' +
      'knowledge base are sent to',
  },
  'integrations.bridle_url': {
    code: OwnerOnlySettingCodes.Destination,
    reason: 'is the chat hub address every agent presents the hub key to',
  },
  'integrations.ranch_api_url': {
    code: OwnerOnlySettingCodes.Destination,
    reason: 'is the API address every agent presents its own token to',
  },
  'integrations.s3_endpoint': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is the storage service the API writes agents’ files and secret ' +
      'stores to',
  },
  'integrations.s3_endpoint_agent': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is the storage service every agent sends its files and the storage ' +
      'keys to',
  },
  'integrations.s3_bucket': {
    code: OwnerOnlySettingCodes.Destination,
    reason: 'is the bucket agents’ files and secret stores are kept in',
  },
  'integrations.aws_region': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is the region whose storage and secret services are sent agents’ ' +
      'files and people’s secrets',
  },
  'integrations.secret_provider': {
    code: OwnerOnlySettingCodes.Destination,
    reason: 'decides where people’s secrets are kept',
  },
  'integrations.aws_secret_prefix': {
    code: OwnerOnlySettingCodes.Destination,
    reason: 'is the name people’s secrets are stored under',
  },
  // The two halves of one key pair. Their stored values are write-only
  // already, which keeps them from being read; it does not keep somebody
  // from putting in the pair of an account of their own, and that account
  // is then where the storage and the secret store are.
  'integrations.aws_access_key_id': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is half of the key pair that decides whose account agents’ files ' +
      'and people’s secrets are written to',
  },
  'integrations.aws_secret_access_key': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is half of the key pair that decides whose account agents’ files ' +
      'and people’s secrets are written to',
  },
  'knowledge.s3_bucket': {
    code: OwnerOnlySettingCodes.Destination,
    reason: 'is the bucket the files of every knowledge base are kept in',
  },
  // The Growth page's analytics host: the analytics key is sent to it.
  'growth.posthog_host': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is the analytics address the Growth page sends the analytics key to',
  },
  // The exception list of the outside-address rule.
  'security.internal_hosts': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'names the hosts inside this installation’s network that the API ' +
      'may call, with the credentials it holds for them',
  },
  // Retired (RANCH-79, K6): this row used to switch off the check of the
  // cluster API's certificate. Nothing reads it now and the catalogue does
  // not name it. It stays in this table so that the row an installation
  // may still hold, and which its start report names when it is true, is
  // the Owner's alone to remove, and nobody else's to put back.
  'infrastructure.kube_skip_tls_verify': {
    code: OwnerOnlySettingCodes.Destination,
    reason:
      'is a retired switch for the check of the cluster’s certificate: ' +
      'nothing reads it, and the row is the Owner’s to remove',
  },
};

export const OWNER_ONLY_SETTING_KEYS: readonly string[] =
  Object.keys(OWNER_ONLY_ENTRIES);

const tidy = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toLowerCase() : '';

export function isOwnerOnlySettingGroup(group: unknown): boolean {
  return OWNER_ONLY_SETTING_GROUPS.includes(tidy(group));
}

/** What a tool and a route answer for a write to the `rancher` group. */
export const OWNER_ONLY_SETTING_TEXT =
  'The «rancher» settings keep the Ranch assistant’s template in step with ' +
  'its source: they are part of what the assistant is built from. Only the ' +
  'Owner can change them.';

/** What they answer for a single key that is the Owner's. */
export const OWNER_ONLY_SETTING_KEY_TEXT = (
  key: string,
  reason: string = OWNER_ONLY_ENTRIES['agent_defaults.image'].reason,
): string => `«${key}» ${reason}. Only the Owner can change it.`;

/**
 * The refusal for a write to `group.name` by anybody but the Owner, with
 * its code; null when the setting is an Admin's to write as before.
 */
export function ownerOnlySetting(
  group: unknown,
  name: unknown,
): IOwnerOnlySetting | null {
  if (isOwnerOnlySettingGroup(group)) {
    return {
      code: OwnerOnlySettingCodes.AssistantBuiltFrom,
      message: OWNER_ONLY_SETTING_TEXT,
    };
  }
  const key = `${tidy(group)}.${tidy(name)}`;
  const entry = Object.prototype.hasOwnProperty.call(OWNER_ONLY_ENTRIES, key)
    ? OWNER_ONLY_ENTRIES[key]
    : undefined;
  return entry
    ? {
        code: entry.code,
        message: OWNER_ONLY_SETTING_KEY_TEXT(key, entry.reason),
      }
    : null;
}

/** The sentence alone: what the settings tools answer with. */
export function ownerOnlySettingRefusal(
  group: unknown,
  name: unknown,
): string | null {
  return ownerOnlySetting(group, name)?.message ?? null;
}

/**
 * The code of the first entries of this table, kept under its old name for
 * the callers that compare with it.
 */
export const OWNER_ONLY_SETTING_CODE = OwnerOnlySettingCodes.AssistantBuiltFrom;
