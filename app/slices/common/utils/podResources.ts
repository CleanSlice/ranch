/**
 * A pod's CPU and memory as people read them (RANCH-15): the landing's card
 * said "1000m · 1Gi", the Kubernetes quantities as stored. Here they become
 * numbers of cores and of gigabytes, for "1 CPU · 1 GB".
 *
 * A binary gigabyte (Gi) is shown as a GB: it is what the person set, and
 * "1 GB" reads as the 1Gi they chose. Anything this does not recognise gives
 * null, and the caller shows the quantity as stored.
 */

/** Cores: "1000m" → 1, "500m" → 0.5, "2" → 2. */
export function cpuCores(quantity: string | null | undefined): number | null {
  const text = (quantity ?? '').trim();
  const milli = /^(\d+(?:\.\d+)?)m$/.exec(text);
  if (milli) return round(Number(milli[1]) / 1000);
  if (/^\d+(?:\.\d+)?$/.test(text)) return round(Number(text));
  return null;
}

const MEMORY_UNITS: Record<string, number> = {
  Ki: 1 / (1024 * 1024),
  Mi: 1 / 1024,
  Gi: 1,
  Ti: 1024,
  K: 1 / (1000 * 1000),
  M: 1 / 1000,
  G: 1,
  T: 1000,
};

/** Gigabytes: "1Gi" → 1, "512Mi" → 0.5, "2G" → 2. */
export function memoryGb(quantity: string | null | undefined): number | null {
  const match = /^(\d+(?:\.\d+)?)(Ki|Mi|Gi|Ti|K|M|G|T)$/.exec((quantity ?? '').trim());
  if (!match) return null;
  return round(Number(match[1]) * MEMORY_UNITS[match[2]!]!);
}

/** One decimal at most: 0.5, 1, 1.5 — never 0.48828125. */
function round(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 10) / 10 || null;
}
