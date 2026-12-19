// Domain types for API keys.

/** Mirror of the API enum, with code-friendly key names. Values match what the
 *  generated SDK / hub expect on the wire. */
export enum ApiKeyScopeTypes {
  EmbedMint = 'embed:mint',
  EmbedMintAdmin = 'embed:mint-admin',
  EventsWrite = 'events:write',
  Admin = 'admin',
}

/**
 * The scopes whose holder acts as an administrator of every agent: issued by
 * the Owner only (RANCH-79). The rule is the API's
 * (`OWNER_ONLY_API_KEY_SCOPES` in `api/src/slices/user/apiKey/domain`); this
 * copy decides what the dialog offers, and `apiKey.types.test.ts` fails when
 * the two stop matching.
 */
export const OWNER_ONLY_API_KEY_SCOPES: readonly ApiKeyScopeTypes[] = [
  ApiKeyScopeTypes.Admin,
  ApiKeyScopeTypes.EmbedMintAdmin,
];

/** The scopes the dialog offers a viewer of this role. */
export function offeredApiKeyScopes(
  viewerRole: string | null | undefined,
  all: readonly ApiKeyScopeTypes[],
): ApiKeyScopeTypes[] {
  return viewerRole === 'Owner'
    ? [...all]
    : all.filter((scope) => !OWNER_ONLY_API_KEY_SCOPES.includes(scope));
}

/** Under the scopes, for a viewer who is not offered all of them. */
export const OWNER_ONLY_SCOPES_TEXT =
  'The scopes embed:mint-admin and admin act as an administrator of every agent. Only the Owner can issue a key with them.';

export interface IApiKeyData {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScopeTypes[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface ICreateApiKeyInput {
  name: string;
  scopes: ApiKeyScopeTypes[];
  expiresAt?: string;
}

export interface ICreatedApiKey {
  apiKey: IApiKeyData;
  /** Plaintext key — returned exactly once at creation. */
  key: string;
}
