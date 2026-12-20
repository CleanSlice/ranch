import { IShareVisitorData } from './shareLink.types';

export interface ICreateShareVisitorInput {
  linkId: string;
  /** One-way hash of the proof. The proof itself never reaches this port. */
  proofHash: string;
  channel: string;
  legacy: boolean;
}

/**
 * Where share visitors are kept (RANCH-79): a hash of each proof and the
 * conversation it opens. The port speaks in hashes only, so no caller can
 * hand it a proof to store, and what it answers carries no hash back.
 */
export abstract class IShareVisitorGateway {
  abstract findByProofHash(
    proofHash: string,
  ): Promise<IShareVisitorData | null>;

  /** The holder of a conversation of this link, when it has one. */
  abstract findByChannel(
    linkId: string,
    channel: string,
  ): Promise<IShareVisitorData | null>;

  /**
   * Inserts one visitor. Throws Prisma `P2002` when the hash is already a
   * row (the same browser asked twice at once) or the conversation already
   * has a holder (two exchanges of one old id).
   */
  abstract create(input: ICreateShareVisitorInput): Promise<IShareVisitorData>;

  /** Moves a row to another proof: the old hash stops matching in the same
   *  statement. Throws `P2002` when the new hash is already a row. */
  abstract rekey(id: string, proofHash: string): Promise<IShareVisitorData>;

  /** Notes when the visitor was last seen. A row that is gone is no error. */
  abstract touch(id: string, at: Date): Promise<void>;

  /**
   * The moment this installation began asking visitors for a proof: what
   * the days of the legacy door are counted from. Written by the migration;
   * an installation without that row gets one now, and answers now.
   */
  abstract proofsSince(): Promise<Date>;
}

/**
 * The one question a share link asks of the chat index: whether an agent
 * has a conversation, open or closed, under this bridle client id. It is
 * how an id from before the change is told from a value nobody has used:
 * the old id is the suffix of a name that exists. Structural on purpose: the
 * chat slice's gateway answers it, and this slice does not import that one's
 * types.
 */
export abstract class IShareConversations {
  abstract hasBridleConversation(
    agentId: string,
    externalUserId: string,
  ): Promise<boolean>;
}
