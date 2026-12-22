/**
 * What the API host says about the API (RANCH-84).
 *
 * The edge answers `/health` for the API while no API pod is ready, with
 * `503`, `X-Ranch-Maintenance: 1` and `{"code":"MAINTENANCE"}`
 * (`k8s/deploy/31-api-maintenance.yaml`). Only that answer means "the API is
 * being updated": a request that got nothing back at all is the person's
 * network, or a host without the contract, and is not called maintenance.
 *
 * The status is not always 503: Traefik's errors middleware keeps the status
 * it caught, so a pod dying mid-request gives `502` with the same marker
 * (seen on a production rollout). Any gateway status, 502 to 504, counts
 * when it carries the marker; the API never sets the marker itself.
 *
 * The probe is a plain GET with no credentials and no custom header, so the
 * browser sends it without a preflight, and the edge's
 * `Access-Control-Allow-Origin: *` is enough to read the answer.
 *
 * Twin of `admin/slices/setup/maintenance/domain/healthProbe.ts`: the same code, changed together.
 */
export type HealthVerdict = 'up' | 'maintenance' | 'unreachable';

export const MAINTENANCE_CODE = 'MAINTENANCE';
export const MAINTENANCE_HEADER = 'X-Ranch-Maintenance';

/** How long one probe may take before it counts as unreachable. */
const PROBE_TIMEOUT_MS = 5_000;
/** Next check while in maintenance, unless the edge says otherwise. */
export const DEFAULT_RETRY_MS = 5_000;
/** The edge's `Retry-After` is honoured within these bounds. */
const MIN_RETRY_MS = 3_000;
const MAX_RETRY_MS = 30_000;

export interface IHealthProbeResult {
  verdict: HealthVerdict;
  /** When to look again; set only for `maintenance`. */
  retryAfterMs: number | null;
}

export function healthUrl(apiUrl: string): string {
  return `${apiUrl.replace(/\/+$/, '')}/health`;
}

/** `Retry-After` in seconds, clamped; a date or garbage falls back. */
export function parseRetryAfter(value: string | null): number {
  const seconds = Number(value);
  if (!value || !Number.isFinite(seconds) || seconds <= 0) return DEFAULT_RETRY_MS;
  return Math.min(MAX_RETRY_MS, Math.max(MIN_RETRY_MS, seconds * 1000));
}

/** The statuses the edge's errors middleware catches (`502-504`). */
function isGatewayStatus(status: number): boolean {
  return status >= 502 && status <= 504;
}

async function readCode(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { code?: unknown } | null;
    return typeof body?.code === 'string' ? body.code : null;
  } catch {
    return null;
  }
}

export async function probeHealth(
  apiUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<IHealthProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetchImpl(healthUrl(apiUrl), {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
    if (res.ok) return { verdict: 'up', retryAfterMs: null };
    const marked =
      res.headers.get(MAINTENANCE_HEADER) === '1' ||
      (await readCode(res)) === MAINTENANCE_CODE;
    if (isGatewayStatus(res.status) && marked) {
      return {
        verdict: 'maintenance',
        retryAfterMs: parseRetryAfter(res.headers.get('Retry-After')),
      };
    }
    return { verdict: 'unreachable', retryAfterMs: null };
  } catch {
    return { verdict: 'unreachable', retryAfterMs: null };
  } finally {
    clearTimeout(timer);
  }
}
