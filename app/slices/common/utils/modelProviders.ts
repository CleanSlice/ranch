/**
 * The model providers an operator can choose, as the landing names them. The
 * lists that decide are in `admin/slices/llm/data/providers.ts` and
 * `api/src/slices/llm/domain/providers.ts`;
 * `scripts/model-providers-twin.test.ts` holds the three together.
 */
export const MODEL_PROVIDERS = ['Anthropic', 'OpenAI'];
