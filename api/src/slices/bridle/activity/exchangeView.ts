/**
 * Who sees a question from one agent to another, and how much of it (RANCH-3).
 *
 * One rule, asked for every viewer of every exchange, by the snapshot and by
 * the socket alike:
 *
 *  1. the person whose conversation it was asked in sees it, with the asked
 *     agent named only when they reach it;
 *  2. an Owner or Admin who manages BOTH agents sees the fact that the two
 *     are talking, and nothing of whose conversation it is;
 *  3. nobody else sees anything.
 *
 * An agent the viewer does not reach is never named: `to` is null, and the
 * console says "asking another agent" and draws no line.
 *
 * Nothing of the task, the reason or the answer is in an exchange to begin
 * with (`IHubExchange`), so no branch here can leak them.
 */
import type {
  HubExchangeStatuses,
  IHubExchange,
} from '../domain/bridle.gateway';

/** `closed`: the asking turn ended before an outcome was known. */
export type ExchangeViewStatuses = HubExchangeStatuses | 'closed';

export interface IExchangeView {
  id: string;
  from: string;
  to: string | null;
  status: ExchangeViewStatuses;
  /** Asked in the viewer's own conversation. */
  own: boolean;
}

export interface IExchangeViewer {
  /** The viewer's chat identity. */
  clientId: string;
  /** Owner or Admin: the roles that are shown connections between agents. */
  seesLinks: boolean;
  reaches(agentId: string): Promise<boolean> | boolean;
  manages(agentId: string): Promise<boolean> | boolean;
}

/** The roles that are shown connections between agents (`GET /agent-links`). */
export function seesLinks(role: string | null | undefined): boolean {
  return role === 'Owner' || role === 'Admin';
}

export async function exchangeViewOf(
  exchange: Omit<IHubExchange, 'status'> & { status: ExchangeViewStatuses },
  viewer: IExchangeViewer,
): Promise<IExchangeView | null> {
  const { id, from, status } = exchange;

  if (exchange.clientId !== null && exchange.clientId === viewer.clientId) {
    // Two people can share an identity (every Owner chats as `admin`), so
    // the identity alone is not enough: this person must reach the agent.
    if (!(await viewer.reaches(from))) return null;
    const named =
      exchange.to !== null &&
      !exchange.masked &&
      (await viewer.reaches(exchange.to));
    return { id, from, to: named ? exchange.to : null, status, own: true };
  }

  // Somebody else's conversation, or nobody's. Without a second agent of
  // this installation there is nothing to draw between.
  if (!viewer.seesLinks || exchange.to === null) return null;
  if (!(await viewer.manages(from))) return null;
  if (!(await viewer.manages(exchange.to))) return null;
  return { id, from, to: exchange.to, status, own: false };
}
