import { AGENT_QUOTA_MAX, AGENT_QUOTA_MIN } from '../domain/agentQuota.types';
import type { IRoleOfferUser } from '../domain/agentQuota.types';

/** The number typed into a quota field, or null when it is not one. */
export function parseAgentQuota(raw: string | number): number | null {
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= AGENT_QUOTA_MIN && n <= AGENT_QUOTA_MAX ? n : null;
}

/** "Ann has 2 agents more than this. None are stopped; they cannot create another." */
export function agentQuotaOverLine(firstName: string, over: number, n: string): string {
  return `${firstName} has ${n} ${over === 1 ? 'agent' : 'agents'} more than this. None are stopped; they cannot create another.`;
}

/** What one account has that the User role does not: "quota 5", "+1 template", "−2 templates". */
export function roleOfferDiffs(user: IRoleOfferUser): string[] {
  const out: string[] = [];
  if (user.quota !== null) out.push(`quota ${user.quota}`);
  if (user.added > 0) out.push(`+${user.added} ${user.added === 1 ? 'template' : 'templates'}`);
  if (user.removed > 0) out.push(`−${user.removed} ${user.removed === 1 ? 'template' : 'templates'}`);
  return out;
}
