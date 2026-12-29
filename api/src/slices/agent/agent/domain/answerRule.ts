/**
 * Who an agent answers (RANCH-126). The truth is `strategyOverride` in the
 * runtime's access store (`RUNTIME_ACCESS_PATH`), which the runtime reads on
 * every check: `public` and `open` answer everyone who writes, `approval` or
 * no override answers only people let in. An operator's choice waits in a
 * record of Ranch's own, which the runtime never writes, until the agent's
 * next start puts it into the store: a running instance writes its copy of
 * the store back over anything written under it.
 */
export const ANSWER_RULE_PATH = 'data/channels/answer-rule.json';

/** What an operator can choose. */
export const ANSWER_RULE_CHOICES = ['everyone', 'let_in'] as const;

export type AnswerRuleChoiceTypes = (typeof ANSWER_RULE_CHOICES)[number];

/** What a store can say: `other` is a rule set from the agent's chat that is neither. */
export const ANSWER_RULES = [...ANSWER_RULE_CHOICES, 'other'] as const;

export type AnswerRuleTypes = (typeof ANSWER_RULES)[number];

export interface IStoreRule {
  rule: AnswerRuleTypes;
  /** The name as the runtime has it, when `rule` is `other`. */
  runtimeName?: string;
}

/** The name the runtime gives each choice. */
const RUNTIME_NAME: Record<AnswerRuleChoiceTypes, string> = {
  everyone: 'public',
  let_in: 'approval',
};

/** The text as a JSON object, or null when it is not one. */
function jsonObject(text: string | null): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text ?? '');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The rule a store's text reads as. No store, no override, and a store that
 * cannot be read all name no rule, and the runtime's own is `approval`.
 */
export function ruleOfStore(current: string | null): IStoreRule {
  const override = jsonObject(current)?.strategyOverride;
  const name = (override as { name?: unknown } | null | undefined)?.name;
  if (typeof name !== 'string' || name === 'approval') {
    return { rule: 'let_in' };
  }
  if (name === 'public' || name === 'open') return { rule: 'everyone' };
  return { rule: 'other', runtimeName: name };
}

/**
 * The store with the rule as its override, or null when the store cannot be
 * read as a JSON object (left alone rather than replaced). The override is
 * replaced whole; `users` and everything else stays as it was found.
 * `current` is null when the agent has no store yet.
 */
export function storeWithRule(
  current: string | null,
  rule: AnswerRuleChoiceTypes,
): string | null {
  const store =
    current === null || current.trim() === ''
      ? { users: {} }
      : jsonObject(current);
  if (!store) return null;
  return JSON.stringify(
    { ...store, strategyOverride: { name: RUNTIME_NAME[rule] } },
    null,
    2,
  );
}

/** The choice a record holds, or null when it holds none. */
export function chosenRule(
  record: string | null,
): AnswerRuleChoiceTypes | null {
  const rule = jsonObject(record)?.rule;
  return ANSWER_RULE_CHOICES.find((choice) => choice === rule) ?? null;
}
