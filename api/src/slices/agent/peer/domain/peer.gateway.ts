import type { IAgentPeerData, PeerOrigin } from './peer.types';
import type { IA2aAgentCard } from './a2a.types';

export interface ICreatePeerInput {
  agentId: string;
  /** Null for external rows (CLEAN-95). */
  peerAgentId: string | null;
  origin: PeerOrigin;
  /** Pair credential — internal rows only. */
  token: string | null;
  /** Bearer presented to the external agent, when it needs one. */
  outboundToken?: string | null;
  cardSnapshot: IA2aAgentCard;
  cardUrl: string;
  cardReadAt: Date;
  /** The person the connection is made for; omitted when nobody is known. */
  createdById?: string | null;
  /** External rows: the one person it serves. Omitted or null ⇒ shared. */
  ownerUserId?: string | null;
}

/** The visitors mark of an internal connection, and who set it (CLEAN-236). */
export interface ISetVisitorsInput {
  open: boolean;
  byUserId: string | null;
}

export interface IUpdateSnapshotInput {
  cardSnapshot: IA2aAgentCard;
  cardUrl: string;
  cardReadAt: Date;
  /** Replace the outbound credential; omit to keep the stored one. */
  outboundToken?: string | null;
}

/** What the running pod last received, for the armed/pending indicator. */
export interface IPeersServedState {
  servedAt: string;
  hash: string;
}

/** A directed internal connection: `agentId` can ask `peerAgentId`. */
export interface IAgentLink {
  agentId: string;
  peerAgentId: string;
}

/**
 * Persistence for directed peer connections (CLEAN-74).
 *
 * `findByToken` is the one read on the hot path of every inbound A2A request:
 * a lookup on a unique column, not a scan. The column is the hash of the
 * credential (RANCH-79); the credential itself is kept beside it, sealed
 * once the installation has a key, because the API presents it again.
 */
export abstract class IPeerGateway {
  /** Peers of this caller, oldest first. Never the connections pointing AT it. */
  abstract listByAgent(agentId: string): Promise<IAgentPeerData[]>;
  /**
   * Every connection to an agent outside this installation. For the start
   * report (RANCH-79): rows whose address the outside-address rule refuses.
   */
  abstract listExternal(): Promise<IAgentPeerData[]>;
  /** Every internal connection of the installation as a directed pair. */
  abstract listInternalLinks(): Promise<IAgentLink[]>;
  abstract findById(id: string): Promise<IAgentPeerData | null>;
  abstract findByPair(
    agentId: string,
    peerAgentId: string,
  ): Promise<IAgentPeerData | null>;
  /**
   * External row imported at this canonical URL for this audience, if any
   * (CLEAN-95, CLEAN-236): `ownerUserId` null finds the shared row, an id
   * finds that person's own. The two never stand in for each other.
   */
  abstract findByCardUrl(
    agentId: string,
    cardUrl: string,
    ownerUserId: string | null,
  ): Promise<IAgentPeerData | null>;
  /** Resolves a presented `ap_` credential to the pair it was issued for. */
  abstract findByToken(token: string): Promise<IAgentPeerData | null>;
  /** `@@unique([agentId, peerAgentId])` turns a double-connect into P2002. */
  abstract create(input: ICreatePeerInput): Promise<IAgentPeerData>;
  abstract updateSnapshot(
    id: string,
    input: IUpdateSnapshotInput,
  ): Promise<IAgentPeerData>;
  /** Sets or clears the visitors mark; saving it either way ends `needsReview`. */
  abstract setVisitors(
    id: string,
    input: ISetVisitorsInput,
  ): Promise<IAgentPeerData>;
  /** Deleting the row is what revokes the credential. */
  abstract delete(id: string): Promise<void>;

  // ── Armed/pending (CLEAN-95) ──────────────────────────────────
  /** Record that the running pod just received this agent's peer list. */
  abstract recordPeersServed(agentId: string, hash: string): Promise<void>;
  abstract readPeersServed(agentId: string): Promise<IPeersServedState | null>;
}
