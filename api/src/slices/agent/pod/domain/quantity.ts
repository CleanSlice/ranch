import { AGENT_SLOT_CPU_MILLI, AGENT_SLOT_MEM_BYTES } from './pod.types';

// Kubernetes resource quantity parsers: the forms the agent manifest, the
// metrics API and an operator emit. Not a full spec implementation; just
// enough for CPU (cores/m/u/n) and memory (decimal + binary suffixes).

export function parseCpuToMilli(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(\d+(?:\.\d+)?)([a-zA-Z]*)$/.exec(value);
  if (!match) return null;
  const num = parseFloat(match[1]);
  switch (match[2]) {
    case '':
      return Math.round(num * 1000);
    case 'm':
      return Math.round(num);
    case 'u':
      return Math.round(num / 1000);
    case 'n':
      return Math.round(num / 1_000_000);
    default:
      return null;
  }
}

const MEMORY_SUFFIX: Record<string, number> = {
  '': 1,
  K: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  E: 1e18,
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
  Pi: 1024 ** 5,
  Ei: 1024 ** 6,
};

export function parseMemoryToBytes(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(\d+(?:\.\d+)?)([a-zA-Z]*)$/.exec(value);
  if (!match) return null;
  const mult = MEMORY_SUFFIX[match[2]];
  if (mult === undefined) return null;
  return Math.round(parseFloat(match[1]) * mult);
}

/**
 * The least an agent may be given (RANCH-67). What an operator sets is the
 * pod's limit; its request is the fixed slot (`AGENT_SLOT_*`), and Kubernetes
 * refuses a pod whose limit is below its request, so an agent set lower
 * would never start.
 */
export const AGENT_RESOURCE_FLOOR = {
  cpu: `${AGENT_SLOT_CPU_MILLI}m`,
  memory: `${AGENT_SLOT_MEM_BYTES / 1024 ** 2}Mi`,
} as const;

/**
 * What is wrong with resources an operator set, one sentence per field, or
 * an empty list. A value that is not a Kubernetes quantity is wrong too: the
 * pod would be refused for it just the same.
 */
export function agentResourceProblems(resources: {
  cpu?: unknown;
  memory?: unknown;
}): string[] {
  const problems: string[] = [];
  const cpu =
    typeof resources.cpu === 'string' ? parseCpuToMilli(resources.cpu) : null;
  if (cpu === null) {
    problems.push('CPU must be a Kubernetes quantity, such as 500m or 1.');
  } else if (cpu < AGENT_SLOT_CPU_MILLI) {
    problems.push(
      `CPU must be at least ${AGENT_RESOURCE_FLOOR.cpu}: every agent pod requests that much, and Kubernetes refuses a limit below it.`,
    );
  }
  const memory =
    typeof resources.memory === 'string'
      ? parseMemoryToBytes(resources.memory)
      : null;
  if (memory === null) {
    problems.push(
      'Memory must be a Kubernetes quantity, such as 512Mi or 2Gi.',
    );
  } else if (memory < AGENT_SLOT_MEM_BYTES) {
    problems.push(
      `Memory must be at least ${AGENT_RESOURCE_FLOOR.memory}: every agent pod requests that much, and Kubernetes refuses a limit below it. An agent that uses the browser needs about 2Gi.`,
    );
  }
  return problems;
}
