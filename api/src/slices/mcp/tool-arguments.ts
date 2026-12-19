import { z } from 'zod';
import type { ToolMetadata } from './decorators/tool.decorator';

/**
 * What a tool call is allowed to carry (RANCH-79): the arguments of a call
 * are parsed with the schema the tool itself declares, before its method
 * runs. The MCP handler calls this for every tool; `tool-arguments.spec.ts`
 * holds it for every tool there is.
 *
 *  - A key the schema does not declare is dropped, at the top and inside
 *    every declared object: zod objects do that unless told otherwise. An
 *    argument declared as open-ended (a record, a value of any shape) keeps
 *    every entry, because that is what its schema says.
 *  - A declared argument of the wrong shape refuses the call. The tool does
 *    not run, and the refusal names the argument and what was expected.
 *  - What the schema declares beyond a type applies too: a default fills in,
 *    a length or a range is held.
 *  - A `null` for an argument the schema lets be left out, and does not
 *    declare `.nullable()`, is read as not sent, at the top and inside every
 *    declared object: some models send null for "nothing", and a call that
 *    means no more than that is not refused for it. A null for a required
 *    argument refuses, a null for a nullable one arrives as null, and a null
 *    inside an open-ended argument is kept.
 *  - A required `confirm` that was not sent is read as `false`. A destructive
 *    tool refuses that itself, after it has looked up what the call is about,
 *    in the sentence models know: "This will delete agent «…». Ask the person
 *    to confirm, then call again with confirm: true." Refused here instead,
 *    the answer would name an argument and say nothing of what is at stake.
 */
export type ParsedToolArguments =
  | { ok: true; args: unknown }
  | {
      ok: false;
      /** The refusal, in words the calling model can act on. */
      text: string;
      /** The declared arguments the refusal is about, for a log line. */
      named: string[];
    };

/** A refusal that lists more than this many arguments helps nobody. */
const MOST_ISSUES_SAID = 5;

export function parseToolArguments(
  metadata: Pick<ToolMetadata, 'name' | 'parameters'>,
  raw: unknown,
): ParsedToolArguments {
  const schema = metadata.parameters;
  // The decorator gives a tool without parameters `z.object({})`, so this is
  // a registration made by hand. Nothing says what such a tool may be handed,
  // so it is handed nothing: the call is refused.
  if (!(schema instanceof z.ZodType)) {
    return {
      ok: false,
      text: `Tool "${metadata.name}" was not run: it declares no schema for its arguments, so nothing can be passed to it. This is a fault in the tool, not in the call.`,
      named: [],
    };
  }

  const parsed = schema.safeParse(
    withConfirmAnswered(schema, withNullsUnsent(schema, raw ?? {})),
  );
  if (parsed.success) return { ok: true, args: parsed.data as unknown };

  const issues = parsed.error.issues.map(closest);
  const said = issues
    .slice(0, MOST_ISSUES_SAID)
    .map(
      (issue) => `\`${argumentOf(schema, issue.path)}\`: ${expected(issue)}`,
    );
  const unsaid = issues.length - said.length;
  return {
    ok: false,
    text:
      `Tool "${metadata.name}" was not run: its arguments are not what it declares. ` +
      said.join('; ') +
      (unsaid > 0 ? `; and ${unsaid} more` : '') +
      '. Correct them and call again.',
    named: [
      ...new Set(
        issues.map((issue) =>
          typeof issue.path[0] === 'string' ? issue.path[0] : 'arguments',
        ),
      ),
    ],
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Through the wrappers that say "may be absent", to what the value must be. */
function inner(schema: z.ZodTypeAny | undefined): z.ZodTypeAny | undefined {
  let at = schema;
  while (
    at instanceof z.ZodOptional ||
    at instanceof z.ZodNullable ||
    at instanceof z.ZodDefault
  ) {
    at = at._def.innerType as z.ZodTypeAny;
  }
  return at;
}

/**
 * Some models send `null` for an argument they have nothing to say about.
 * Where the schema lets the argument be left out and gives `null` no meaning
 * of its own, that is what the null says, so the key is taken out before the
 * parse: the tool sees an argument that was not sent, and a default fills in.
 * The schema is walked together with the value, through declared objects and
 * lists, so the same holds for a key of a nested object.
 *
 * Left as sent, for the schema to judge: a null for a required argument
 * (refused), a null where the schema says `.nullable()` (it means "clear"),
 * and anything inside an argument declared as open-ended or as one of several
 * forms, which this walk does not enter.
 *
 * The copy is made by spread and written only under keys the schema names,
 * so a `__proto__` key in the call stays an ordinary key that the parse drops.
 */
function withNullsUnsent(
  schema: z.ZodTypeAny | undefined,
  value: unknown,
): unknown {
  const at = inner(schema);
  if (at instanceof z.ZodArray && Array.isArray(value)) {
    return value.map((held) =>
      withNullsUnsent(at.element as z.ZodTypeAny, held),
    );
  }
  if (!(at instanceof z.ZodObject) || !isRecord(value)) return value;
  const out: Record<string, unknown> = { ...value };
  for (const [key, declared] of Object.entries(
    at.shape as Record<string, z.ZodTypeAny>,
  )) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const held = value[key];
    if (held !== null) {
      out[key] = withNullsUnsent(declared, held);
    } else if (
      declared.safeParse(undefined).success &&
      !declared.safeParse(null).success
    ) {
      delete out[key];
    }
  }
  return out;
}

/**
 * A call that leaves out a `confirm` the schema requires as a yes or a no has
 * not confirmed anything: say so in the type the tool declares. An optional
 * `confirm` is left alone, the tool reads its absence itself; so is one that
 * was sent, whatever it holds, for the schema to judge.
 */
function withConfirmAnswered(schema: z.ZodTypeAny, raw: unknown): unknown {
  if (!(schema instanceof z.ZodObject) || !isRecord(raw)) return raw;
  if (raw.confirm !== undefined) return raw;
  const confirm = (schema.shape as Record<string, z.ZodTypeAny>).confirm;
  if (!confirm) return raw;
  if (confirm.safeParse(undefined).success) return raw;
  if (!confirm.safeParse(false).success) return raw;
  return { ...raw, confirm: false };
}

/**
 * Where in the arguments an issue is, in the names the schema declares:
 * `limit`, `setup.image`, `ranges[2].sheet`. A key the caller chose, an entry
 * of a record, is not repeated: it is caller's data like any value, so the
 * refusal says `secrets[entry]`.
 */
function argumentOf(schema: z.ZodTypeAny, path: (string | number)[]): string {
  let at = inner(schema);
  let out = '';
  for (const segment of path) {
    const options: (z.ZodTypeAny | undefined)[] =
      at instanceof z.ZodUnion
        ? (at.options as z.ZodTypeAny[]).map((option) => inner(option))
        : [at];
    if (typeof segment === 'number') {
      const list = options.find((option) => option instanceof z.ZodArray);
      out += `[${segment}]`;
      at = inner(list?.element as z.ZodTypeAny | undefined);
      continue;
    }
    const declaring = options.find(
      (option) =>
        option instanceof z.ZodObject &&
        Object.prototype.hasOwnProperty.call(option.shape, segment),
    );
    if (declaring instanceof z.ZodObject) {
      out += out ? `.${segment}` : segment;
      at = inner((declaring.shape as Record<string, z.ZodTypeAny>)[segment]);
      continue;
    }
    const record = options.find((option) => option instanceof z.ZodRecord);
    out += '[entry]';
    at = inner(record?.valueSchema as z.ZodTypeAny | undefined);
  }
  return out || 'arguments';
}

/**
 * What was expected, never what was sent: an argument may hold a secret, and
 * a refusal is read by the model, kept in the transcript and may be logged.
 * Zod's own messages name types, bounds and formats, which come from the
 * schema; the two that repeat the input (a value outside an enum, the keys a
 * strict object refuses) are worded here instead.
 */
function expected(issue: z.ZodIssue): string {
  switch (issue.code) {
    case z.ZodIssueCode.invalid_type:
      return issue.received === z.ZodParsedType.undefined
        ? `required, expected ${issue.expected}`
        : `expected ${issue.expected}, received ${issue.received}`;
    case z.ZodIssueCode.invalid_enum_value:
      return `expected one of ${oneOf(issue.options)}`;
    case z.ZodIssueCode.invalid_literal:
      return `expected ${JSON.stringify(issue.expected)}`;
    case z.ZodIssueCode.unrecognized_keys:
      return 'holds keys it does not declare';
    case z.ZodIssueCode.invalid_union:
      return expectedOfUnion(issue);
    case z.ZodIssueCode.invalid_string:
      // Zod has no words for a pattern unless the schema brings its own.
      return issue.message === 'Invalid'
        ? 'is not in the format it must have'
        : issue.message;
    default:
      return issue.message;
  }
}

const oneOf = (values: readonly unknown[]): string =>
  values.map((value) => JSON.stringify(value)).join(', ');

/** What each form of a union said first about the value. */
const firstOfEachForm = (issue: z.ZodInvalidUnionIssue): z.ZodIssue[] =>
  issue.unionErrors.flatMap((error) => error.issues.slice(0, 1));

/**
 * A union fails once per form it accepts. A value that has the outline of one
 * form and fails inside it (a list where a list is allowed, with a number in
 * it) is best told where inside: the deepest issue stands for the union.
 */
function closest(issue: z.ZodIssue): z.ZodIssue {
  if (issue.code !== z.ZodIssueCode.invalid_union) return issue;
  const inside = firstOfEachForm(issue)
    .filter((first) => first.path.length > issue.path.length)
    .sort((a, b) => b.path.length - a.path.length)[0];
  return inside ? closest(inside) : issue;
}

/** Every form failed on the value itself: say the forms. */
function expectedOfUnion(issue: z.ZodInvalidUnionIssue): string {
  const first = firstOfEachForm(issue);
  if (first.every((form) => form.code === z.ZodIssueCode.invalid_type)) {
    const forms = first as z.ZodInvalidTypeIssue[];
    const types = [...new Set(forms.map((form) => form.expected))];
    return forms[0].received === z.ZodParsedType.undefined
      ? `required, expected ${types.join(' or ')}`
      : `expected ${types.join(' or ')}, received ${forms[0].received}`;
  }
  if (first.every((form) => form.code === z.ZodIssueCode.invalid_literal)) {
    return `expected one of ${oneOf(
      (first as z.ZodInvalidLiteralIssue[]).map((form) => form.expected),
    )}`;
  }
  return 'is in none of the forms it may take';
}
