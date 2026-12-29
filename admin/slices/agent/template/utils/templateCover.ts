/**
 * What the drawn cover of a template looks like (RANCH-117). The use case
 * gives the colours and the icon, the id gives the light, so neighbours differ
 * and a template keeps its cover when it is renamed.
 *
 * Twin: admin and app carry the same text, so that a template has one cover in
 * both (scripts/template-cover-twin.test.ts).
 */
export const TEMPLATE_USE_CASES = [
  'support',
  'research',
  'documents',
  'data',
  'marketing',
  'commerce',
  'website',
  'development',
  'testing',
  'general',
] as const;

export type TemplateUseCase = (typeof TEMPLATE_USE_CASES)[number];

const LOOKS: Record<TemplateUseCase, { main: string; second: string; icon: string }> = {
  support: {
    main: '#F5A16B',
    second: '#c9a1e4',
    icon: 'M4 5h16v11H10l-5 4v-4H4zM8.5 9.5h7M8.5 12.5h4',
  },
  research: {
    main: '#c9a1e4',
    second: '#F5A16B',
    icon: 'M16.5 10.5a6 6 0 1 1-12 0a6 6 0 0 1 12 0zM15 15l5.5 5.5M8 10.5h5M10.5 8v5',
  },
  documents: {
    main: '#e2836a',
    second: '#f0c27a',
    icon: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 15h6M9 18h3',
  },
  data: {
    main: '#f0c27a',
    second: '#d77b61',
    icon: 'M19 6a7 2.8 0 1 1-14 0a7 2.8 0 0 1 14 0zM5 6v12c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8V6M5 12c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8',
  },
  marketing: {
    main: '#ef93a8',
    second: '#F5A16B',
    icon: 'M4 10v4h3l9 5V5L7 10zM19 9.5a3.5 3.5 0 0 1 0 5M8 14.5l1.2 5h2.4',
  },
  commerce: {
    main: '#8fd0ac',
    second: '#f0c27a',
    icon: 'M5 8h14l1 13H4zM8.5 11V6.5a3.5 3.5 0 0 1 7 0V11',
  },
  website: {
    main: '#86c3e8',
    second: '#c9a1e4',
    icon: 'M3 4.5h18v15H3zM3 9h18M5.8 6.75h.01M8.3 6.75h.01M11 11.5l6 2.2-2.6 1.1-1.1 2.6z',
  },
  development: {
    main: '#a4a9f2',
    second: '#c9a1e4',
    icon: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14',
  },
  testing: {
    main: '#c3cf84',
    second: '#8fd0ac',
    icon: 'M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M11.5 6.5h8.5M11.5 12.5h8.5M11.5 18.5h8.5',
  },
  general: {
    main: '#dcc9be',
    second: '#F5A16B',
    icon: 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z',
  },
};

const PATTERNS = ['rings', 'diagonals', 'arcs'] as const;

/** FNV-1a, 32 bit: a small change of the id moves everything. */
function hashOf(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** `x` and `y` are the centre of the main light in a 640 by 340 picture. */
export function templateCover(id: string | null, useCase: TemplateUseCase | null) {
  const look = LOOKS[useCase ?? 'general'];
  if (id === null) return { ...look, x: 320, y: 300, tilt: 0, pattern: PATTERNS[0] };

  const hash = hashOf(id);
  const pick = (shift: number, from: number, to: number) =>
    Math.round((from + (((hash >>> shift) % 100) / 100) * (to - from)) * 10) / 10;

  return {
    ...look,
    x: pick(0, 90, 550),
    y: pick(5, 250, 350),
    tilt: pick(9, -35, 35),
    pattern: PATTERNS[(hash >>> 3) % 3]!,
  };
}
