/**
 * The dispatcher rule, for every real tool (RANCH-79): load every `*.tool.ts`
 * under src/slices, read the @Tool metadata off each method the way
 * McpRegistryService does, and put the schema each tool declares through the
 * parse the MCP handler applies before a tool's method runs
 * (`parseToolArguments`). For every tool, an argument it does not declare is
 * dropped, and a declared one of the wrong type refuses the call and is named
 * in the refusal.
 *
 * No tool is exempt from the parse, and none may opt out of it: a schema that
 * is not a plain zod object, or that lets unknown keys through, fails here.
 * What a tool takes without a fixed list of keys it has to declare as such,
 * and each of those arguments is listed below with its reason.
 */
import 'reflect-metadata';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { z } from 'zod';
import { MCP_TOOL_METADATA_KEY, type ToolMetadata } from './decorators';
import { parseToolArguments } from './tool-arguments';

jest.mock('@kubernetes/client-node', () => ({
  KubeConfig: class {
    loadFromDefault() {}
    loadFromCluster() {}
    makeApiClient() {
      return {};
    }
  },
  CoreV1Api: class {},
  CustomObjectsApi: class {},
  Log: class {},
  Watch: class {},
}));

const SLICES = join(__dirname, '..');

function toolFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules') continue;
      out.push(...toolFiles(full));
    } else if (entry.endsWith('.tool.ts')) {
      out.push(full);
    }
  }
  return out.sort();
}

interface Discovered {
  file: string;
  className: string;
  method: string;
  metadata: ToolMetadata;
}

const loadErrors: string[] = [];

function discover(): Discovered[] {
  const found: Discovered[] = [];
  for (const file of toolFiles(SLICES)) {
    let mod: Record<string, unknown>;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
      mod = require(file) as Record<string, unknown>;
    } catch (e) {
      loadErrors.push(
        `${relative(SLICES, file)}: ${(e as Error).stack ?? String(e)}`,
      );
      continue;
    }
    for (const [className, exported] of Object.entries(mod)) {
      if (typeof exported !== 'function' || !exported.prototype) continue;
      const proto = exported.prototype as Record<string, unknown>;
      for (const method of Object.getOwnPropertyNames(proto)) {
        if (method === 'constructor') continue;
        // Descriptors, not property reads: a getter on the prototype must not
        // run without `this`.
        const descriptor = Object.getOwnPropertyDescriptor(proto, method);
        const ref = descriptor?.value as unknown;
        if (typeof ref !== 'function') continue;
        const metadata = Reflect.getMetadata(MCP_TOOL_METADATA_KEY, ref) as
          | ToolMetadata
          | undefined;
        if (metadata) {
          found.push({
            file: relative(SLICES, file),
            className,
            method,
            metadata,
          });
        }
      }
    }
  }
  return found;
}

/**
 * Arguments that are open-ended by declaration: a map whose keys the caller
 * chooses, or a value of any shape. The parse keeps every entry of them, as
 * the schema says, so what travels in one is the tool's to check. A new one
 * is added here with the reason it cannot be a fixed list of keys.
 */
const OPEN_ENDED: Record<string, string> = {
  'replace_agent_secrets.store':
    'the whole secret store of an agent, name to value; the names are the agent’s own',
  'preview_template_install_from_git.params':
    'values for the params a template manifest declares; the install service checks them against that manifest',
  'install_template_from_git.params':
    'values for the params a template manifest declares; the install service checks them against that manifest',
  'install_template_from_git.secrets':
    'secrets by the names the template manifest refers to; the install service resolves them',
  'create_template.defaultConfig':
    'the default config of a template, free-form JSON the runtime reads',
  'create_template.paddockConfig':
    'the evaluation config of a template, free-form JSON',
  'update_template.defaultConfig':
    'the default config of a template, free-form JSON the runtime reads',
  'update_template.paddockConfig':
    'the evaluation config of a template, free-form JSON',
  'create_paddock_scenario.setup.files':
    'the workspace files of a scenario, path to content',
  'create_paddock_scenario.setup.env':
    'the environment of a scenario, name to value',
  'update_paddock_scenario.setup.files':
    'the workspace files of a scenario, path to content',
  'update_paddock_scenario.setup.env':
    'the environment of a scenario, name to value',
  'upsert_setting.value': 'a setting holds a string or any JSON value',
};

const UNDECLARED = 'undeclaredByTheTool';

type Shape = Record<string, z.ZodTypeAny>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Through the wrappers that say "may be absent", to what the value must be. */
function inner(schema: z.ZodTypeAny): z.ZodTypeAny {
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
 * What a schema is made of, as far as this spec can walk it. A construct it
 * does not know (a transform, a refinement, an intersection) is reported, so
 * that whoever adds the first one decides here what the parse does with it.
 */
function census(
  schema: z.ZodTypeAny,
  path: string,
  found: { openEnded: string[]; problems: string[] },
): void {
  const at = inner(schema);
  if (at instanceof z.ZodObject) {
    const def = at._def as { unknownKeys: string; catchall: z.ZodTypeAny };
    if (def.unknownKeys !== 'strip' || !(def.catchall instanceof z.ZodNever)) {
      found.problems.push(
        `${path || 'the schema'} keeps keys it does not declare (strict, passthrough or catchall)`,
      );
    }
    for (const [key, value] of Object.entries(at.shape as Shape)) {
      census(value, path ? `${path}.${key}` : key, found);
    }
    return;
  }
  if (at instanceof z.ZodArray) {
    census(at.element as z.ZodTypeAny, path, found);
    return;
  }
  if (at instanceof z.ZodUnion) {
    for (const option of at.options as z.ZodTypeAny[]) {
      census(option, path, found);
    }
    return;
  }
  if (
    at instanceof z.ZodRecord ||
    at instanceof z.ZodUnknown ||
    at instanceof z.ZodAny
  ) {
    found.openEnded.push(path);
    return;
  }
  if (
    at instanceof z.ZodString ||
    at instanceof z.ZodNumber ||
    at instanceof z.ZodBoolean ||
    at instanceof z.ZodEnum ||
    at instanceof z.ZodNativeEnum ||
    at instanceof z.ZodLiteral
  ) {
    return;
  }
  found.problems.push(
    `${path || 'the schema'} is a ${String((at._def as { typeName?: string }).typeName)}, which this spec cannot walk`,
  );
}

const STRING_SAMPLES = [
  'sample',
  'sample-name',
  'https://example.com/sitemap.xml',
  'person@example.com',
  '00000000-0000-4000-8000-000000000000',
  // A repository as owner/name (`import_skill`).
  'sample-owner/sample-name',
];
const NUMBER_SAMPLES = [1, 0, 10, 0.5];

/** A value the schema accepts, every optional argument included. */
function sample(schema: z.ZodTypeAny, path: string): unknown {
  const at = inner(schema);
  if (at instanceof z.ZodObject) {
    return Object.fromEntries(
      Object.entries(at.shape as Shape).map(([key, value]) => [
        key,
        sample(value, path ? `${path}.${key}` : key),
      ]),
    );
  }
  if (at instanceof z.ZodArray) {
    const least = (at._def as { minLength: { value: number } | null })
      .minLength;
    const one = sample(at.element as z.ZodTypeAny, path);
    return Array.from({ length: Math.max(least?.value ?? 1, 1) }, () => one);
  }
  if (at instanceof z.ZodRecord) {
    return { entry: sample(at.valueSchema as z.ZodTypeAny, path) };
  }
  if (at instanceof z.ZodUnion) {
    return sample((at.options as z.ZodTypeAny[])[0], path);
  }
  if (at instanceof z.ZodEnum) return (at.options as string[])[0];
  if (at instanceof z.ZodNativeEnum) {
    return Object.values(at.enum as Record<string, unknown>)[0];
  }
  if (at instanceof z.ZodLiteral) return at.value as unknown;
  if (at instanceof z.ZodBoolean) return true;
  if (at instanceof z.ZodUnknown || at instanceof z.ZodAny) return 'anything';
  const candidates: unknown[] =
    at instanceof z.ZodString
      ? STRING_SAMPLES
      : at instanceof z.ZodNumber
        ? NUMBER_SAMPLES
        : [];
  const fits = candidates.find((candidate) => at.safeParse(candidate).success);
  if (fits === undefined) {
    throw new Error(`no sample value fits \`${path}\`: add one to this spec`);
  }
  return fits;
}

/** The same value, with a key no schema declares in every declared object. */
function withUndeclared(schema: z.ZodTypeAny, value: unknown): unknown {
  const at = inner(schema);
  if (at instanceof z.ZodObject && isRecord(value)) {
    const shape = at.shape as Shape;
    const out: Record<string, unknown> = { [UNDECLARED]: 'never-arrives' };
    for (const [key, held] of Object.entries(value)) {
      out[key] = key in shape ? withUndeclared(shape[key], held) : held;
    }
    return out;
  }
  if (at instanceof z.ZodArray && Array.isArray(value)) {
    return value.map((held) =>
      withUndeclared(at.element as z.ZodTypeAny, held),
    );
  }
  return value;
}

/**
 * Values of five different types, so that whatever one argument is declared
 * as, at least one of them is of another type. An argument that takes all
 * five takes anything, and is open-ended.
 */
const OTHER_TYPES: unknown[] = [
  { wrong: 'shape' },
  'wrong-type',
  12345,
  true,
  ['wrong'],
];

const wrongTypeFor = (schema: z.ZodTypeAny): { value: unknown } | null => {
  const value = OTHER_TYPES.find(
    (candidate) => !schema.safeParse(candidate).success,
  );
  return value === undefined ? null : { value };
};

interface Walked {
  name: string;
  where: string;
  metadata: ToolMetadata;
  shape: Shape | null;
  /** Arguments the tool's own schema accepts, or why none could be built. */
  valid: Record<string, unknown> | null;
  problems: string[];
  openEnded: string[];
}

function walk(tool: Discovered): Walked {
  const parameters = tool.metadata.parameters as z.ZodTypeAny;
  const found = { openEnded: [] as string[], problems: [] as string[] };
  const walked: Walked = {
    name: tool.metadata.name,
    where: `${tool.file} ${tool.className}.${tool.method}`,
    metadata: tool.metadata,
    shape: null,
    valid: null,
    problems: found.problems,
    openEnded: found.openEnded,
  };
  if (!(parameters instanceof z.ZodObject)) {
    found.problems.push('parameters is not a z.object');
    return walked;
  }
  walked.shape = parameters.shape as Shape;
  census(parameters, '', found);
  try {
    walked.valid = sample(parameters, '') as Record<string, unknown>;
  } catch (e) {
    found.problems.push((e as Error).message);
  }
  return walked;
}

/**
 * What a refused call is told. The model has to be able to act on it (which
 * argument, what was expected), and an argument may hold a secret, so nothing
 * that was sent is repeated: not a value, not a key the caller chose.
 */
describe('the refusal of a call names the argument and what was expected', () => {
  const refusal = (parameters: z.ZodTypeAny, raw: unknown): string => {
    const parsed = parseToolArguments({ name: 'read_sheet', parameters }, raw);
    return parsed.ok ? 'accepted' : parsed.text;
  };

  it('starts with the tool and ends with what to do', () => {
    expect(refusal(z.object({ id: z.string() }), { id: 7 })).toBe(
      'Tool "read_sheet" was not run: its arguments are not what it declares. `id`: expected string, received number. Correct them and call again.',
    );
  });

  it('names a place inside a list and inside a declared object', () => {
    const parameters = z.object({
      ranges: z.array(z.object({ sheet: z.string() })),
    });
    expect(
      refusal(parameters, { ranges: [{ sheet: 'first' }, { sheet: 2 }] }),
    ).toContain('`ranges[1].sheet`: expected string, received number');
  });

  it('says every form an argument may take', () => {
    const parameters = z.object({ sheet: z.union([z.string(), z.number()]) });
    expect(refusal(parameters, { sheet: true })).toContain(
      '`sheet`: expected string or number, received boolean',
    );
    expect(refusal(parameters, {})).toContain(
      '`sheet`: required, expected string or number',
    );
  });

  it('points inside the form the value came closest to', () => {
    const parameters = z.object({
      document: z.union([z.string(), z.array(z.string())]),
    });
    expect(refusal(parameters, { document: ['first', 2] })).toContain(
      '`document[1]`: expected string, received number',
    );
  });

  it('lists the choices, not the value that was none of them', () => {
    const parameters = z.object({
      period: z.union([z.literal('7d'), z.literal('30d')]),
      kind: z.enum(['string', 'json']),
    });
    const said = refusal(parameters, {
      period: 'sent-value',
      kind: 'sent-value',
    });
    expect(said).toContain('`period`: expected one of "7d", "30d"');
    expect(said).toContain('`kind`: expected one of "string", "json"');
    expect(said).not.toContain('sent-value');
  });

  it('holds a range and a format the schema states, in the schema’s words', () => {
    const parameters = z.object({
      limit: z.number().int().min(1).max(100).optional(),
      name: z
        .string()
        .regex(/^[a-z]+$/)
        .optional(),
      slug: z
        .string()
        .regex(/^[a-z]+$/, 'lowercase letters only')
        .optional(),
    });
    expect(refusal(parameters, { limit: 500 })).toContain(
      '`limit`: Number must be less than or equal to 100',
    );
    const said = refusal(parameters, {
      name: 'Sent Value',
      slug: 'Sent Value',
    });
    expect(said).toContain('`name`: is not in the format it must have');
    expect(said).toContain('`slug`: lowercase letters only');
    expect(said).not.toContain('Sent Value');
  });

  it('stops listing after five arguments and says how many more there are', () => {
    const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const parameters = z.object(
      Object.fromEntries(keys.map((key) => [key, z.string()])),
    );
    const said = refusal(parameters, {});
    expect(said).toContain('`e`: required, expected string; and 2 more.');
    expect(said).not.toContain('`f`');
  });

  it('refuses arguments that are not an object, and reads none as empty', () => {
    const parameters = z.object({ label: z.string().optional() });
    expect(refusal(parameters, 'text')).toContain(
      '`arguments`: expected object, received string',
    );
    expect(refusal(parameters, undefined)).toBe('accepted');
    expect(refusal(parameters, null)).toBe('accepted');
  });
});

describe('every @Tool receives only what its schema declares (RANCH-79)', () => {
  const tools = discover().map(walk);
  const said = (tool: Walked, problem: string) =>
    `${tool.name} (${tool.where}): ${problem}`;

  it('loads every tool file', () => {
    expect(loadErrors).toEqual([]);
  });

  it('finds the tool set (sanity: the registry holds well over a hundred)', () => {
    expect(tools.length).toBeGreaterThan(100);
  });

  it('every tool declares a zod object that drops what it does not declare, all the way down', () => {
    const problems = tools.flatMap((t) => t.problems.map((p) => said(t, p)));
    expect(problems).toEqual([]);
  });

  it('the parse accepts arguments the tool’s own schema accepts', () => {
    const refused = tools
      .filter((t) => t.valid !== null)
      .map((t) => ({ t, parsed: parseToolArguments(t.metadata, t.valid) }))
      .flatMap(({ t, parsed }) => (parsed.ok ? [] : [said(t, parsed.text)]));
    expect(refused).toEqual([]);
  });

  it('an argument a tool does not declare is dropped, at the top and inside every declared object', () => {
    const problems: string[] = [];
    for (const t of tools) {
      if (!t.valid || !t.shape) continue;
      const expected = parseToolArguments(t.metadata, t.valid);
      const parsed = parseToolArguments(
        t.metadata,
        withUndeclared(t.metadata.parameters as z.ZodTypeAny, t.valid),
      );
      if (!expected.ok || !parsed.ok) {
        problems.push(said(t, 'the call was refused'));
        continue;
      }
      if (JSON.stringify(parsed.args).includes(UNDECLARED)) {
        problems.push(said(t, 'the undeclared argument reached the tool'));
      }
      const extra = Object.keys(parsed.args as object).filter(
        (key) => !(key in t.shape!),
      );
      if (extra.length > 0) {
        problems.push(said(t, `received ${extra.join(', ')}`));
      }
      // Nothing else was lost with it.
      if (JSON.stringify(parsed.args) !== JSON.stringify(expected.args)) {
        problems.push(said(t, 'what it declares arrived changed'));
      }
    }
    expect(problems).toEqual([]);
  });

  it('a declared argument of the wrong type refuses the call and is named in the refusal', () => {
    const problems: string[] = [];
    const neverProbed: string[] = [];
    for (const t of tools) {
      if (!t.valid || !t.shape) continue;
      let probed = 0;
      for (const [key, schema] of Object.entries(t.shape)) {
        const wrong = wrongTypeFor(schema);
        if (!wrong) continue;
        probed += 1;
        const parsed = parseToolArguments(t.metadata, {
          ...t.valid,
          [key]: wrong.value,
        });
        if (parsed.ok) {
          problems.push(said(t, `\`${key}\` of the wrong type was accepted`));
        } else if (
          !parsed.named.includes(key) ||
          !parsed.text.includes(`\`${key}`) ||
          !parsed.text.includes(t.name)
        ) {
          problems.push(said(t, `the refusal does not name \`${key}\``));
        }
      }
      if (probed === 0 && Object.keys(t.shape).length > 0) {
        neverProbed.push(t.name);
      }
    }
    expect(problems).toEqual([]);
    // A tool that declares arguments has at least one that can be wrong.
    expect(neverProbed).toEqual([]);
  });

  it('a `null` for an optional argument is read as not sent, and one the schema gives a meaning arrives as null', () => {
    const problems: string[] = [];
    let optional = 0;
    let nullable = 0;
    for (const t of tools) {
      if (!t.valid || !t.shape) continue;
      for (const [key, schema] of Object.entries(t.shape)) {
        if (!schema.safeParse(undefined).success) continue;
        const { [key]: _left, ...without } = t.valid;
        const parsed = parseToolArguments(t.metadata, {
          ...t.valid,
          [key]: null,
        });
        if (!parsed.ok) {
          problems.push(said(t, `\`${key}: null\` refused: ${parsed.text}`));
          continue;
        }
        const received = parsed.args as Record<string, unknown>;
        if (schema.safeParse(null).success) {
          nullable += 1;
          if (received[key] !== null) {
            problems.push(said(t, `\`${key}: null\` did not arrive as null`));
          }
          continue;
        }
        optional += 1;
        const absent = parseToolArguments(t.metadata, without);
        if (
          !absent.ok ||
          JSON.stringify(received) !== JSON.stringify(absent.args)
        ) {
          problems.push(said(t, `\`${key}: null\` is not read as not sent`));
        }
      }
    }
    expect(problems).toEqual([]);
    // Sanity: most tools have an argument that may be left out, and a few
    // have one that null clears.
    expect(optional).toBeGreaterThan(100);
    expect(nullable).toBeGreaterThan(5);
  });

  it('the updates whose stored value a null clears still receive that null', () => {
    // Their gateways clear on null. Read as not sent, the call would answer
    // success and change nothing.
    const cleared: Array<[string, string]> = [
      ['update_paddock_scenario', 'setup'],
      ['update_mcp_server', 'description'],
      ['update_template', 'useCase'],
    ];
    for (const [name, key] of cleared) {
      const tool = tools.find((t) => t.name === name);
      const parsed = parseToolArguments(tool!.metadata, {
        ...tool!.valid,
        [key]: null,
      });
      expect(parsed.ok && (parsed.args as Record<string, unknown>)[key]).toBe(
        null,
      );
    }
  });

  it('a `null` for a required argument refuses the call', () => {
    const problems: string[] = [];
    for (const t of tools) {
      if (!t.valid || !t.shape) continue;
      for (const [key, schema] of Object.entries(t.shape)) {
        if (schema.safeParse(undefined).success) continue;
        if (schema.safeParse(null).success) continue;
        const parsed = parseToolArguments(t.metadata, {
          ...t.valid,
          [key]: null,
        });
        if (parsed.ok || !parsed.named.includes(key)) {
          problems.push(said(t, `\`${key}: null\` was accepted`));
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('a required `confirm` left out is read as "not confirmed", so the tool itself says what it is about to do', () => {
    const asking = tools.filter(
      (t) => t.shape?.confirm && !t.shape.confirm.safeParse(undefined).success,
    );
    // Sanity: destructive tools are the ones that require it.
    expect(asking.length).toBeGreaterThan(20);
    const problems: string[] = [];
    for (const t of asking) {
      if (!t.valid) continue;
      const { confirm: _left, ...rest } = t.valid;
      const parsed = parseToolArguments(t.metadata, rest);
      if (!parsed.ok) {
        problems.push(said(t, parsed.text));
      } else if ((parsed.args as { confirm?: unknown }).confirm !== false) {
        problems.push(said(t, 'confirm did not arrive as false'));
      }
    }
    expect(problems).toEqual([]);
  });

  it('every destructive tool takes `confirm` as a yes or a no and nothing else', () => {
    const problems: string[] = [];
    for (const t of tools) {
      if (!t.metadata.destructive || !t.valid) continue;
      const parsed = parseToolArguments(t.metadata, {
        ...t.valid,
        confirm: 'yes',
      });
      if (parsed.ok) problems.push(said(t, 'took the word "yes" for confirm'));
    }
    expect(problems).toEqual([]);
  });

  it('every open-ended argument is listed with its reason, and every listed one still exists', () => {
    const declared = tools
      .flatMap((t) => t.openEnded.map((path) => `${t.name}.${path}`))
      .sort();
    expect(declared).toEqual(Object.keys(OPEN_ENDED).sort());
    expect(
      Object.entries(OPEN_ENDED)
        .filter(([, reason]) => reason.trim().length === 0)
        .map(([argument]) => argument),
    ).toEqual([]);
  });
});
