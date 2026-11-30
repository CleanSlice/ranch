// Domain types for LLM credentials.

export interface ILlmCredentialData {
  id: string;
  provider: string;
  model: string;
  fallbackModel: string | null;
  label: string | null;
  /** Whether a key is stored. The key itself is write-only, never read back (CLEAN-275). */
  apiKeySet: boolean;
  status: string;
  supportsChat: boolean;
  supportsEmbedding: boolean;
  /** The Ranch assistant is built from it: read-only to anybody but the Owner (CLEAN-271). */
  assistantDependency: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ILlmHealthCheckResult {
  ok: boolean;
  latencyMs: number;
  provider: string;
  model: string;
  error?: string;
}

export interface ILlmCredentialInput {
  provider: string;
  model: string;
  /**
   * A new key. Required to create; on an update an empty one keeps the stored
   * key, which the form never holds (CLEAN-275).
   */
  apiKey: string;
  fallbackModel?: string;
  label?: string;
  status?: string;
  supportsChat?: boolean;
  supportsEmbedding?: boolean;
}
