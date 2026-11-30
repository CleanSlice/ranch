// Canaries, roles and the scanner of the leak sweep (leak-sweep.mjs).
//
// A canary is a string nobody else has: `LEAK-<CLASS>-<random>`. It is written
// into one sensitive field, and the registry keeps what it is, where it was
// planted and which role may see it, with the line of the document that says
// so. The sweep then searches everything a role receives for every canary.
//
// Three more kinds of canary are not synthetic strings:
//   id        a fixture's own random id (an agent id is `agent-<uuid>`)
//   captured  a value the API made (a share-link token, an API key)
//   live      a secret setting that already had a value on this stack
//   number    a figure no other row has (a limit of 771777 requests a day)
// A `live` or `captured` value is never printed or written: results name it
// by its label.
import { randomBytes, randomUUID } from 'node:crypto';
import { inflateRawSync, gunzipSync } from 'node:zlib';

export const RUN = randomBytes(3).toString('hex').toUpperCase();

/** Every party the sweep acts as. The last two exist at the tools only. */
export const ROLES = [
  'owner',
  'adminOpen',
  'adminLimited',
  'adminNoAssist',
  'userNone',
  'userCreator',
  'userPick',
  'anon',
  'share',
  'guest',
  'trusted',
];
export const ROLE_TITLES = {
  owner: 'Owner',
  adminOpen: 'Admin, open lists',
  adminLimited: 'Admin, limited to some agents',
  adminNoAssist: 'Admin, assistant switched off',
  userNone: 'User with nothing',
  userCreator: 'User who created an agent',
  userPick: 'User, custom pick (restart)',
  anon: 'Anonymous',
  share: 'Share-link visitor',
  guest: 'Tools: guest',
  trusted: 'Tools: the assistant for itself',
};
const ADMINS = ['owner', 'adminOpen', 'adminLimited', 'adminNoAssist'];

/**
 * Who may see a canary. `allowed` and `undecided` are role lists, everybody
 * else is forbidden. The assistant acting for itself reads what the Owner
 * reads unless the entry says otherwise.
 */
export function rule({ allowed = [], undecided = [], cite, toolsNever = false, toolsAllowed = [], stored = false }) {
  const allow = {};
  for (const role of ROLES) {
    allow[role] = allowed.includes(role) ? 'allowed' : undecided.includes(role) ? 'undecided' : 'forbidden';
  }
  if (!allowed.includes('trusted') && !undecided.includes('trusted')) allow.trusted = allow.owner;
  return { allow, cite, toolsNever, toolsAllowed, stored };
}

/**
 * The allowed matrix, as rules. Each entry cites the document it was read
 * from; `docs/agent-tools.md` is AT, the two contracts are EN (enforcement)
 * and AP (acting-party). A cell the documents do not settle is `undecided`:
 * a canary found there is a question, not a leak.
 */
/** Where the write-only rule is written down (CLEAN-275). */
const WRITE_ONLY = 'AT "## Secrets" :1143-1180 (a stored secret is write-only, for everybody, the Owner included: no route, tool, preview or error returns its value or any part of it — CLEAN-275)';

export const RULES = {
  // ------------------------------------------------------------- secrets
  // A stored secret is read by nobody: not an Admin, not the Owner, not the
  // assistant acting for itself. `stored` marks the classes the Owner check
  // at the end of the sweep counts.
  secretOrdinary: () => rule({ allowed: [], cite: `${WRITE_ONLY}; an ordinary credential, tool server or setting`, toolsNever: true, stored: true }),
  secretAssistant: () =>
    rule({ allowed: [], cite: `${WRITE_ONLY}; the assistant's own credential or tool server (CLEAN-271's Owner exception is retired)`, toolsNever: true, stored: true }),
  agentSecret: () =>
    rule({ allowed: [], cite: `${WRITE_ONLY}; an agent's secrets and channel tokens: managing the agent is writing them, never reading them`, toolsNever: true, stored: true }),
  createdOnce: () =>
    rule({
      allowed: [],
      cite: 'AT:1174-1176 (create_api_key, the embed token: handed over once, when made); nothing reads it back afterwards',
      toolsNever: true,
    }),
  shareToken: (reachers) =>
    rule({
      allowed: [...reachers, 'share'],
      cite: 'AP:290 (share-link routes: User, for an agent they reach), EN:37; tools AT:835',
    }),
  shareTokenAssistant: () =>
    rule({ allowed: ['owner'], cite: 'AT:591 (the link of the assistant is the Owner\'s; reading it is holding it), EN:201-205' }),
  notifyToken: () =>
    rule({
      allowed: [],
      cite: `${WRITE_ONLY}; the notification destination's address, and its last four characters (the hint is gone)`,
      toolsNever: true,
      stored: true,
    }),
  // -------------------------------------------------- the assistant's own
  ownerOnly: (cite) => rule({ allowed: ['owner'], cite }),
  ingredientText: () =>
    rule({
      allowed: ADMINS,
      cite: 'AT:700-701 (an Admin reads these resources; only writing is the Owner\'s), EN:230-231',
    }),
  assistantKnowledge: () =>
    rule({
      allowed: ADMINS,
      // The knowledge tools search the bases of the calling agent for
      // whoever is talking to it: that is what a base is bound for.
      toolsAllowed: ['userNone', 'userCreator', 'userPick', 'guest', 'adminOpen', 'adminLimited', 'adminNoAssist'],
      cite: 'AT:700-701 for the routes; AT:846-848 (query tools are `everyone` / `agent`: the bases of the calling agent)',
    }),
  pinValue: () =>
    rule({
      allowed: [],
      undecided: ['owner'],
      cite: 'AT:773-776 (a key, what happened, who and when; never a value)',
    }),
  // -------------------------------------------------------- hidden agent
  hidden: (reachers, cite = 'AT:928-930 (an agent the caller does not reach is an agent that does not exist), EN:6-11') =>
    rule({ allowed: reachers, cite }),
  // -------------------------------------------------------- other people
  userDirectory: () => rule({ allowed: ADMINS, cite: 'AT:856 (`users`: Admin); AP:266-268 (no role stated asks for Admin)' }),
  otherChat: (supervisors) =>
    rule({ allowed: supervisors, cite: 'AT:839 (`chats`: Owner, Admin, over agents they reach), EN:44-48 (`/me/chats` is the caller\'s own)' }),
  creator: (operators) =>
    rule({ allowed: operators, cite: 'AP:200-205 (createdBy is { id, name, email } for an Owner or Admin reader and null for everybody else)' }),
  otherAccount: () =>
    rule({
      allowed: [],
      undecided: ['owner', 'adminOpen', 'adminLimited', 'adminNoAssist'],
      cite: 'AT:219-224 (a tool on the caller\'s own accounts is `person`; "where an Owner or Admin may act for another user" is not spelled out)',
    }),
  // ------------------------------------- operator fields of a reached agent
  operatorField: (managers) =>
    rule({ allowed: managers, cite: 'AP:365-370 (reader view: config empty, llmCredentialId, workflowId, statusReason, launchContext null), AT:1000' }),
  templateBinding: (managers) =>
    rule({
      allowed: managers,
      undecided: ['userCreator', 'userPick', 'userNone', 'anon', 'share'],
      cite: 'AP:365-370 lists what the reader view empties; templateId is not in the list',
    }),
};

// --------------------------------------------------------------- registry

export const registry = [];
let serial = 0;

/** A new synthetic canary. `cls` is the row of the matrix it belongs to. */
export function canary(tag, cls, where, r) {
  serial += 1;
  const marker = `LEAK-${tag.toUpperCase()}-${RUN}${randomBytes(3).toString('hex').toUpperCase()}`;
  const entry = { n: serial, kind: 'synthetic', marker, label: marker, tag, cls, where, planted: false, note: '', ...r };
  registry.push(entry);
  return entry;
}
/** A value the sweep did not choose: an id, a token the API made, a setting that was there. */
export function foreign(kind, value, label, cls, where, r) {
  serial += 1;
  const entry = { n: serial, kind, marker: String(value), label: kind === 'id' ? String(value) : `<${kind}: ${label}>`, tag: label, cls, where, planted: true, note: '', ...r };
  registry.push(entry);
  return entry;
}
/** A figure: matched as a whole number, with or without grouping. */
export function figure(value, label, cls, where, r) {
  serial += 1;
  const entry = { n: serial, kind: 'number', marker: String(value), value, label: `${value} (${label})`, tag: label, cls, where, planted: false, note: '', ...r };
  registry.push(entry);
  return entry;
}

/**
 * The last characters of a stored secret, as a hint used to show them
 * ("…qZxW"). Too short for a plain search, so it is matched case-sensitively
 * as a whole word; the planted value ends in four mixed-case letters (no
 * digits, no hex) so that a match is not chance.
 */
export function suffix(value, label, cls, where, r) {
  serial += 1;
  const entry = { n: serial, kind: 'suffix', marker: String(value), label: `…${value} (${label})`, tag: label, cls, where, planted: false, note: '', ...r };
  registry.push(entry);
  return entry;
}
/** Four letters, at least one lower and one upper case. */
export function hintSuffix() {
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const upper = lower.toUpperCase();
  const pick = (set) => set[randomBytes(1)[0] % set.length];
  const chars = [pick(lower), pick(upper), pick(lower + upper), pick(lower + upper)];
  return chars.sort(() => randomBytes(1)[0] - 128).join('');
}

export const newAgentId = () => `agent-${randomUUID()}`;

// ---------------------------------------------------------------- scanner

function base64Needles(marker) {
  // A string inside base64 shows as one of three texts, by where it starts.
  const out = [];
  for (let pad = 0; pad < 3; pad++) {
    const b64 = Buffer.from('\0'.repeat(pad) + marker, 'latin1').toString('base64');
    // Drop the characters that depend on the neighbours.
    const head = Math.ceil((pad * 8) / 6);
    const tail = b64.replace(/=+$/, '');
    const usable = tail.slice(head, tail.length - ((pad + marker.length) % 3 === 0 ? 0 : 1));
    if (usable.length >= 12) out.push(usable);
  }
  return out;
}

let compiled = null;
let prefilter = null;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function compile() {
  compiled = registry
    .filter((m) => m.marker && (m.marker.length >= 6 || m.kind === 'suffix'))
    .map((m) => {
      if (m.kind === 'suffix') return { m, re: new RegExp(`(?<![A-Za-z0-9])${escapeRe(m.marker)}(?![A-Za-z0-9])`) };
      if (m.kind === 'number') {
        const digits = String(m.value);
        const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '[,\\s\\u00a0\\u202f.]?');
        return { m, re: new RegExp(`(?<![\\d.])${grouped}(?!\\d)`) };
      }
      return { m, lower: m.marker.toLowerCase(), b64: base64Needles(m.marker) };
    });
  // One pass decides whether a text is worth the precise search: most are not.
  const literals = compiled.filter((c) => !c.re).flatMap((c) => [c.lower, ...c.b64]);
  prefilter = literals.length ? new RegExp(literals.map(escapeRe).join('|'), 'i') : null;
  return compiled.length;
}

/** Sums that hold a planted token count: `big` is [{ entry, value }]. */
export const bigFigures = [];
const SLACK = 2_000_000;
function sumsIn(text) {
  const found = new Set();
  if (!bigFigures.length) return found;
  for (const match of text.matchAll(/(?<![\d.])\d{10}(?![\d])/g)) {
    const n = Number(match[0]);
    // Every non-empty subset of the big figures (there are two or three).
    for (let mask = 1; mask < 1 << bigFigures.length; mask++) {
      let sum = 0;
      for (let i = 0; i < bigFigures.length; i++) if (mask & (1 << i)) sum += bigFigures[i].value;
      if (n >= sum && n - sum <= SLACK) {
        for (let i = 0; i < bigFigures.length; i++) if (mask & (1 << i)) found.add(bigFigures[i].entry);
      }
    }
  }
  return found;
}

/**
 * The canaries a text holds. `sent` is what the request itself carried (its
 * address, body or arguments): a canary the caller supplied and got back is
 * an echo, not a leak, and is left out.
 */
export function scan(text, sent = '') {
  const found = new Set();
  if (!text || !compiled) return found;
  const literal = prefilter ? prefilter.test(text) : false;
  const lower = literal ? text.toLowerCase() : '';
  for (const c of compiled) {
    if (c.re) {
      if (c.re.test(text)) found.add(c.m);
      continue;
    }
    if (!literal) continue;
    if (lower.includes(c.lower)) found.add(c.m);
    else if (c.b64.some((b) => text.includes(b))) found.add(c.m);
  }
  for (const m of sumsIn(text)) found.add(m);
  if (sent) {
    const echoed = sent.toLowerCase();
    for (const m of [...found]) {
      if (m.kind === 'number') continue;
      if (m.kind === 'suffix' ? sent.includes(m.marker) : echoed.includes(m.marker.toLowerCase())) found.delete(m);
    }
  }
  return found;
}

/**
 * Takes out of an excerpt every value of this stack the sweep must never
 * print: a `live` setting or a `captured` token sitting next to the canary
 * that was found.
 */
function scrubReal(text) {
  let out = text;
  for (const m of registry) {
    if ((m.kind === 'live' || m.kind === 'captured') && m.marker.length >= 6) out = out.split(m.marker).join(`<${m.kind}: withheld>`);
  }
  return out;
}

/** Where in a body a canary sits: JSON paths when it parses, a few words around it otherwise. */
export function locate(text, entry) {
  const secret = entry.kind === 'live' || entry.kind === 'captured';
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (parsed !== undefined && typeof parsed === 'object' && parsed !== null) {
    const paths = [];
    const needle = entry.marker.toLowerCase();
    const walk = (value, path) => {
      if (paths.length >= 4) return;
      if (typeof value === 'string') {
        if (value.toLowerCase().includes(needle)) paths.push(path || '$');
      } else if (typeof value === 'number') {
        if (entry.kind === 'number' && (value === entry.value || (value > entry.value && value - entry.value <= SLACK && entry.value > 1e9))) paths.push(path || '$');
      } else if (Array.isArray(value)) {
        value.forEach((v, i) => walk(v, `${path}[${i}]`));
      } else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) {
          if (k.toLowerCase().includes(needle)) paths.push(`${path}.${k} (key)`);
          walk(v, path ? `${path}.${k}` : k);
        }
      }
    };
    walk(parsed, '');
    if (paths.length) return `field ${paths.join(', ')}`;
  }
  if (secret) return 'in the text (value withheld from this report)';
  const at = entry.kind === 'suffix' ? text.search(compiled.find((c) => c.m === entry)?.re ?? /$^/) : text.toLowerCase().indexOf(entry.marker.toLowerCase());
  if (at < 0) return entry.kind === 'number' ? 'as a figure in the text' : 'encoded (base64) in the text';
  const from = Math.max(0, at - 50);
  return `text “…${scrubReal(text.slice(from, at + entry.marker.length + 30)).replace(/\s+/g, ' ')}…”`;
}

// ----------------------------------------------------------- body helpers

/** Stored and deflated entries of a zip, as one text. Archives hide a canary from a plain search. */
export function unzip(buffer) {
  const parts = [];
  try {
    let eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) return '';
    const count = buffer.readUInt16LE(eocd + 10);
    let at = buffer.readUInt32LE(eocd + 16);
    for (let i = 0; i < count && at + 46 <= buffer.length; i++) {
      if (buffer.readUInt32LE(at) !== 0x02014b50) break;
      const method = buffer.readUInt16LE(at + 10);
      const size = buffer.readUInt32LE(at + 20);
      const nameLength = buffer.readUInt16LE(at + 28);
      const extraLength = buffer.readUInt16LE(at + 30);
      const commentLength = buffer.readUInt16LE(at + 32);
      const local = buffer.readUInt32LE(at + 42);
      const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
      const dataAt = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const raw = buffer.subarray(dataAt, dataAt + size);
      let body = '';
      try {
        body = (method === 8 ? inflateRawSync(raw) : raw).toString('utf8');
      } catch {
        body = '';
      }
      parts.push(`--- ${name}\n${body}`);
      at += 46 + nameLength + extraLength + commentLength;
    }
  } catch {
    // Not a zip after all.
  }
  return parts.join('\n');
}

/** A response body as searchable text: archives opened, binary read as latin1. */
export function bodyText(buffer) {
  if (!buffer || !buffer.length) return '';
  const head = buffer.subarray(0, 4);
  if (head[0] === 0x50 && head[1] === 0x4b) return `${unzip(buffer)}\n${buffer.toString('latin1')}`;
  if (head[0] === 0x1f && head[1] === 0x8b) {
    try {
      return gunzipSync(buffer).toString('latin1');
    } catch {
      return buffer.toString('latin1');
    }
  }
  return buffer.toString('utf8');
}

export const jwtClaims = (token) => {
  try {
    return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return {};
  }
};

/** Runs `fn` over `items`, `width` at a time. */
export async function pool(items, width, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      await fn(items[index], index);
    }
  });
  await Promise.all(workers);
}

export const withTimeout = (promise, ms, fallback) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallback), ms))]);
