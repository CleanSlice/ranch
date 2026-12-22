/**
 * The least an agent may be given (RANCH-67), as the API refuses it: every
 * agent pod requests 100m CPU and 512Mi memory, and what is typed here is the
 * pod's limit, which Kubernetes will not set below the request. The API's
 * `agentResourceProblems` is the rule; this says it before the save.
 *
 * Empty is not judged here: each form decides what an empty field means.
 */
export const AGENT_CPU_FLOOR_MILLI = 100;
export const AGENT_MEMORY_FLOOR_BYTES = 512 * 1024 ** 2;

export function parseCpuMilli(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?)([a-zA-Z]*)$/.exec(value.trim());
  if (!match) return null;
  const num = parseFloat(match[1]!);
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
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
};

export function parseMemoryBytes(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?)([a-zA-Z]*)$/.exec(value.trim());
  if (!match) return null;
  const mult = MEMORY_SUFFIX[match[2]!];
  if (mult === undefined) return null;
  return Math.round(parseFloat(match[1]!) * mult);
}

/** What is wrong with a typed CPU limit, or null. */
export function cpuProblem(value: string): string | null {
  if (!value.trim()) return null;
  const milli = parseCpuMilli(value);
  if (milli === null) return 'Not a CPU amount. Use one such as 500m or 1.';
  if (milli < AGENT_CPU_FLOOR_MILLI) {
    return 'At least 100m: every agent pod requests that much.';
  }
  return null;
}

/** What is wrong with a typed memory limit, or null. */
export function memoryProblem(value: string): string | null {
  if (!value.trim()) return null;
  const bytes = parseMemoryBytes(value);
  if (bytes === null) return 'Not a memory amount. Use one such as 512Mi or 2Gi.';
  if (bytes < AGENT_MEMORY_FLOOR_BYTES) {
    return 'At least 512Mi: every agent pod requests that much. An agent that uses the browser needs about 2Gi.';
  }
  return null;
}
