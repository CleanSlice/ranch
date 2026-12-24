import { createHash, randomBytes } from 'crypto';
import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { IShareLinkGateway } from './shareLink.gateway';
import {
  IShareConversations,
  IShareVisitorGateway,
} from './shareVisitor.gateway';
import {
  IShareLegacyExchange,
  IShareLinkData,
  IShareLinkState,
  IShareResolved,
  IShareVisitorData,
  IShareVisitorEntry,
  SHARE_CHANNEL_BYTES,
  SHARE_CLIENT_PREFIX,
  SHARE_LEGACY_DOOR_DAYS,
  SHARE_LEGACY_RECENT_DAYS,
  SHARE_LEGACY_TAB_HOURS,
  SHARE_PROOF_MIN_LENGTH,
  SHARE_PROOF_RE,
  SHARE_TOKEN_BYTES,
  SHARE_TOKEN_PREFIX,
  SHARE_VISITOR_RE,
  ShareLinkErrorCodes,
  ShareVisitorRefusals,
} from './shareLink.types';
import { IAgentData, IAgentGateway } from '#/agent/agent/domain';
import { ITemplateGateway } from '#/agent/template/domain';
import { ISkillGateway } from '#/skill/domain';
import { AgentLimitService } from '#/agent/limit/domain';
import {
  attachmentsForVisitor,
  describeForVisitor,
  limitsForVisitor,
  skillsForVisitor,
} from './shareAgentInfo';

/**
 * The share-link grant for one agent (CLEAN-66).
 *
 * Owner side (`getState` / `share` / `regenerate` / `revoke`) always runs
 * behind a JWT and 404s when the agent does not exist. Visitor side
 * (`resolveForVisitor` / `authorizeChat`) is unauthenticated, so it answers
 * with deliberately uniform errors: an unknown token and a revoked token are
 * indistinguishable (FR-013), and a rejected chat request is 403 — never 401,
 * which the console's axios interceptor would turn into a /login redirect.
 *
 * Tokens are secrets: they are returned to the owner and to nobody else, and
 * are never written to a log line.
 *
 * A visitor is somebody who holds the link AND a proof of their own
 * (RANCH-79): a value their browser made and keeps, of which this side
 * stores a hash. The link says which agent; the proof says which
 * conversation. The proof is a secret like the token: it is never logged,
 * never put in an error, and never becomes part of a name. See `admit` for
 * the whole rule, the ids from before the change included.
 */
@Injectable()
export class ShareLinkService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ShareLinkService.name);
  private pruneTimer?: ReturnType<typeof setInterval>;

  /** `proofsSince`, asked once: the answer never changes. */
  private proofsSince: Promise<Date> | undefined;

  /**
   * The old ids exchanged while this process has been up, as
   * `agentId` + NUL + id, each with the link and the row it was exchanged
   * for: what a log line about it may name. For the one question a socket
   * handshake asks with nothing awaited (`knownExchanged`). One entry per
   * exchange, and there are at most as many exchanges as there were
   * conversations before the change.
   */
  private readonly exchanged = new Map<
    string,
    { linkId: string; visitorId: string }
  >();
  private readonly exchangeListeners = new Set<
    (exchange: IShareLegacyExchange) => void
  >();

  constructor(
    private gateway: IShareLinkGateway,
    private agents: IAgentGateway,
    private templates: ITemplateGateway,
    private skills: ISkillGateway,
    private limits: AgentLimitService,
    private visitors: IShareVisitorGateway,
    private conversations: IShareConversations,
  ) {}

  onModuleInit(): void {
    void this.pruneVisitors();
    this.pruneTimer = setInterval(
      () => void this.pruneVisitors(),
      VISITOR_PRUNE_EVERY_MS,
    );
    this.pruneTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.pruneTimer) clearInterval(this.pruneTimer);
  }

  /** Removes the visitor rows nobody came back to (RANCH-93). Never fatal. */
  async pruneVisitors(): Promise<void> {
    try {
      const removed = await this.visitors.prune(
        new Date(Date.now() - SHARE_VISITOR_RETENTION_DAYS * DAY_MS),
      );
      if (removed) {
        this.logger.log(
          `Removed ${removed} share visitor row(s) not seen for ${SHARE_VISITOR_RETENTION_DAYS} days`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Share visitor rows were not pruned: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async getState(agentId: string): Promise<IShareLinkState> {
    await this.requireAgent(agentId);
    return this.toState(await this.gateway.findByAgent(agentId));
  }

  /** Create-or-return: idempotent while the link is active, mints a fresh
   *  token when there is no row or the link was revoked. */
  async share(agentId: string, userId: string): Promise<IShareLinkState> {
    await this.requireAgent(agentId);
    return this.ensureLink(agentId, userId, false);
  }

  /** Always ends with a token that has never been valid before; the previous
   *  one dies in the same UPDATE (FR-007). */
  async regenerate(agentId: string, userId: string): Promise<IShareLinkState> {
    await this.requireAgent(agentId);
    return this.ensureLink(agentId, userId, true);
  }

  /** No-op (still 200 with the current state) when there is nothing to
   *  revoke, so the console never has to special-case the button. */
  async revoke(agentId: string, userId: string): Promise<IShareLinkState> {
    await this.requireAgent(agentId);
    const existing = await this.gateway.findByAgent(agentId);
    if (!existing || existing.revokedAt) return this.toState(existing);
    return this.toState(await this.gateway.revoke(agentId, userId));
  }

  /** Visitor-facing lookup for `/share?token=…`. Everything that is not an
   *  active link pointing at a live agent answers with one identical 404. */
  async resolveForVisitor(token: string): Promise<IShareResolved> {
    const link = token ? await this.gateway.findByToken(token) : null;
    if (!link || link.revokedAt) throw this.notFound();

    const agent = await this.agents.findById(link.agentId);
    if (!agent) throw this.notFound();

    const { templateDescription, skills, exampleQuestions } =
      await this.readTemplate(agent);

    // Every key is named: this is the one place an anonymous caller reads
    // about an agent, so nothing reaches it by being on a record.
    return {
      agentId: agent.id,
      agentName: agent.name,
      agentStatus: agent.status,
      description: describeForVisitor(agent.config, templateDescription),
      skills: skillsForVisitor(skills),
      exampleQuestions,
      limits: limitsForVisitor(this.limits.getLimits(agent.id)),
      attachments: attachmentsForVisitor(),
    };
  }

  /**
   * The template's description, skills and questions, or nothing. The link and the agent
   * are what make a share page work; this is what decorates it, so a template
   * that is gone or a lookup that fails costs the visitor a few lines of the
   * info panel and never the chat.
   */
  private async readTemplate(agent: IAgentData): Promise<{
    templateDescription: string | null;
    skills: { title: string; description: string | null }[];
    exampleQuestions: string[];
  }> {
    let templateDescription: string | null = null;
    let exampleQuestions: string[] = [];
    try {
      const template = await this.templates.findById(agent.templateId);
      if (!template) return { templateDescription, skills: [], exampleQuestions };
      templateDescription = template.description ?? null;
      exampleQuestions = template.exampleQuestions ?? [];
      const skillIds = template.skillIds ?? [];
      const found = skillIds.length
        ? await this.skills.findByIds(skillIds)
        : [];
      // The lookup answers in no particular order; the template's own order
      // is the one the owner arranged, and it keeps the list from
      // reshuffling between two polls of an open page.
      const skills = [...found].sort(
        (a, b) => skillIds.indexOf(a.id) - skillIds.indexOf(b.id),
      );
      return { templateDescription, skills, exampleQuestions };
    } catch {
      return { templateDescription, skills: [], exampleQuestions };
    }
  }

  /**
   * Per-request authorization for a share visitor's chat traffic. The HTTP
   * routes, the attachment guard and the socket (its handshake and every
   * message) all ask here, so the rule is the same on each. Returns the chat
   * client id, which is the name of the visitor's conversation, so the caller
   * can register the visitor on the bridle hub. Revocation takes effect on
   * the very next message: there is no cached decision anywhere.
   *
   * `presented` is the visitor's proof. It used to become the name
   * (`share-<presented>`), so the name was a key; it is looked up by its
   * hash now (`admit`), and the name is whatever the row says.
   */
  async authorizeChat(
    token: string,
    agentId: string,
    presented: string,
  ): Promise<string> {
    const link = token ? await this.gateway.findByToken(token) : null;
    if (!link || link.revokedAt || link.agentId !== agentId) {
      throw new ForbiddenException({ code: ShareLinkErrorCodes.LinkInvalid });
    }
    if (!presented || !SHARE_VISITOR_RE.test(presented)) {
      throw new ForbiddenException({
        code: ShareLinkErrorCodes.VisitorInvalid,
      });
    }
    return this.admit(link, presented);
  }

  /**
   * What the share page asks before it opens the chat (RANCH-79): which
   * conversation this browser's proof opens. It is also the one place an id
   * from before the change is exchanged: the page sends the proof it has
   * just made and, beside it, the old id its browser kept. The proof is the
   * browser's own, made there and stored there before it is first sent, so
   * no answer has to carry a secret back, and an answer that is lost on the
   * way loses nothing.
   *
   * A link that is not live is the same 404 `resolveForVisitor` gives. An
   * old id that can no longer be exchanged is a 403 that says so
   * (`SHARE_VISITOR_REPLACED`, `SHARE_VISITOR_EXPIRED`); the page then
   * enters again without it and starts a new conversation.
   */
  async enterAsVisitor(
    token: string,
    proof: string,
    legacyId?: string,
  ): Promise<IShareVisitorEntry> {
    const link = token ? await this.gateway.findByToken(token) : null;
    if (!link || link.revokedAt) throw this.notFound();
    if (!proof || !SHARE_VISITOR_RE.test(proof)) {
      throw new ForbiddenException({
        code: ShareLinkErrorCodes.VisitorInvalid,
      });
    }
    if (!SHARE_PROOF_RE.test(proof)) {
      throw this.refuseVisitor(ShareLinkErrorCodes.VisitorInvalid);
    }
    // An old id equal to the proof is no exchange: the value that was on
    // display would become its own proof. It is taken as an old page's
    // request is, with nothing stored. One of the wrong shape names nothing.
    const old =
      legacyId && legacyId !== proof && SHARE_VISITOR_RE.test(legacyId)
        ? legacyId
        : undefined;
    return {
      agentId: link.agentId,
      channel: await this.admit(link, proof, old),
    };
  }

  /**
   * Whether this value is an old id that was exchanged for a proof since
   * this process started. From memory, with nothing awaited: the last
   * question of a socket's handshake, asked in the same turn in which the
   * socket takes its place, so that an exchange is either seen by it or
   * comes after and finds the socket (`onLegacyExchanged`).
   *
   * A yes is a refusal: the caller turns the socket away. It is written
   * down here, as every other second presentation is, because only this
   * side knows which link and which row to name.
   */
  knownExchanged(agentId: string, presented: string): boolean {
    const taken = this.exchanged.get(exchangeKey(agentId, presented));
    if (!taken) return false;
    this.warnPresentedAgain(taken.linkId, taken.visitorId);
    return true;
  }

  /**
   * Called when an id from before the change has been exchanged for a
   * proof, so that whoever holds sockets admitted on that id alone closes
   * them: an open socket keeps receiving the conversation. Returns the
   * function that stops listening.
   */
  onLegacyExchanged(
    listener: (exchange: IShareLegacyExchange) => void,
  ): () => void {
    this.exchangeListeners.add(listener);
    return () => {
      this.exchangeListeners.delete(listener);
    };
  }

  /**
   * Which conversation a presented value opens for this link's agent, or a
   * refusal. The whole rule (RANCH-79, finding A39):
   *
   *  1. **A proof that is known** (its hash is a row) opens the row's
   *     conversation. This is every request of every visitor after their
   *     first.
   *  2. **A value an old page was given a row for**, presented as the old
   *     id beside a new proof: the row moves to the new proof. A page loaded
   *     before the release presents its one value as it always did; when
   *     that value named nothing it was taken as a proof (4), and the page
   *     loaded after the release must not lose that conversation.
   *  3. **An id from before the change**: the value, or the old id beside
   *     it, is the suffix of the name of a conversation. That name was on
   *     display, and the id is all a returning browser can present that
   *     this side can check, so the door for it is as narrow as it goes
   *     (`legacyDoorFor`):
   *       - the conversation has a holder already: refused
   *         (`SHARE_VISITOR_REPLACED`) and written down as a warning. The
   *         id was exchanged, and opens nothing again;
   *       - the conversation began before the change, is still open (not
   *         closed with New chat, not deleted), had a message in the last
   *         `SHARE_LEGACY_RECENT_DAYS`, and no more than
   *         `SHARE_LEGACY_DOOR_DAYS` have passed since the release:
   *         otherwise refused (`SHARE_VISITOR_EXPIRED`) when it is there
   *         and too old, and no old id at all (4) when it is closed, gone or
   *         began after the change;
   *       - presented beside a proof: the proof becomes the conversation's
   *         holder, in one write that two exchanges cannot both win, and
   *         one log line says so;
   *       - presented alone: only a tab that was open when the release
   *         landed does that honestly, so it is taken for
   *         `SHARE_LEGACY_TAB_HOURS` after the release and no longer, with
   *         nothing stored and one log line per admission. After those
   *         hours it is refused (`SHARE_PAGE_OUTDATED`): the tab reloads,
   *         and the reloaded page exchanges the id as above.
   *  4. **Anything else is a new visitor**: a row for the hash, and a name
   *     the server makes up, unrelated to the proof.
   *     **Except a value that is a name.** What is, or was, the suffix of
   *     the name of a conversation of this agent (open, closed with New
   *     chat, begun after the change, or held by another visitor) is on
   *     display, and is never stored as a proof: refused
   *     (`SHARE_VISITOR_INVALID`). So the suffix of a name read off the
   *     console opens nothing, for as long as the name exists.
   *  5. **A known proof with an old id beside it** is the first case,
   *     unless the door for that id is open: then the browser takes the old
   *     conversation and leaves the one it had. That is a visitor who was
   *     refused once (somebody exchanged their id before them) and whose
   *     conversation was given back by deleting the other holder's row by
   *     hand. It is never refused a second time: it has a conversation.
   */
  private async admit(
    link: IShareLinkData,
    presented: string,
    legacyId?: string,
  ): Promise<string> {
    const agentId = link.agentId;
    const proofHash = hashProof(agentId, presented);

    const known = await this.visitors.findByProofHash(proofHash);
    if (known) {
      // Nothing is asked about the old id once it can change nothing.
      if (legacyId === undefined || known.legacy) return this.seen(known);
      if (!(await this.legacyDoorOpen())) return this.seen(known);
      const oldChannel = `${SHARE_CLIENT_PREFIX}${legacyId}`;
      const door = await this.legacyDoorFor(link, oldChannel);
      if (door.state !== 'open') return this.seen(known);
      return this.exchange(link, legacyId, proofHash, oldChannel, known);
    }

    if (legacyId !== undefined) {
      const moved = await this.moveToProof(agentId, legacyId, proofHash);
      if (moved) return moved;
    }

    const old = legacyId ?? presented;
    const oldChannel = `${SHARE_CLIENT_PREFIX}${old}`;
    const door = await this.legacyDoorFor(link, oldChannel);
    if (door.state === 'held') {
      this.warnPresentedAgain(link.id, door.holderId);
      throw this.refuseVisitor(ShareLinkErrorCodes.VisitorReplaced);
    }
    if (door.state === 'shut') {
      throw this.refuseVisitor(ShareLinkErrorCodes.VisitorExpired);
    }
    if (door.state === 'open') {
      if (legacyId !== undefined) {
        return this.exchange(link, legacyId, proofHash, oldChannel);
      }
      if (!(await this.legacyTabOpen())) {
        throw this.refuseVisitor(ShareLinkErrorCodes.PageOutdated);
      }
      // The row of the conversation, not its name: the name is the id.
      this.logger.log(
        `Share conversation opened on its old id alone, by a page from before the change: linkId=${link.id} conversationId=${door.conversationId} at=${new Date().toISOString()}`,
      );
      return oldChannel;
    }

    // What is about to be stored as a proof must not be a name: the old id
    // presented alone that names a closed or later conversation, or a
    // "proof" that somebody read off a screen.
    const proofIsName =
      legacyId === undefined
        ? door.state === 'named'
        : (await this.legacyDoorFor(link, `${SHARE_CLIENT_PREFIX}${presented}`))
            .state !== 'none';
    if (proofIsName || presented.length < SHARE_PROOF_MIN_LENGTH) {
      throw this.refuseVisitor(ShareLinkErrorCodes.VisitorInvalid);
    }
    return this.begin(link, proofHash);
  }

  /**
   * How the door stands for one name, taken as that of a conversation from
   * before the change:
   *
   *  - `held`: the conversation has a holder made by an exchange. The id
   *    was used;
   *  - `none`: nothing has that name;
   *  - `named`: something has that name and it is no such conversation: it
   *    was closed, or it began after the change (its name was made up by
   *    the server and was never anybody's id, whether or not it still has
   *    its holder, and whether or not it has a message yet);
   *  - `shut`: it is one, and too old: the days since the release are
   *    over, or it has been silent for too long;
   *  - `open`.
   */
  private async legacyDoorFor(
    link: IShareLinkData,
    channel: string,
  ): Promise<
    | { state: 'held'; holderId: string }
    | { state: 'open'; conversationId: string }
    | { state: 'none' | 'named' | 'shut' }
  > {
    const holder = await this.visitors.findByChannel(link.id, channel);
    if (holder) {
      return holder.legacy
        ? { state: 'held', holderId: holder.id }
        : { state: 'named' };
    }
    const found = await this.conversations.bridleConversationNamed(
      link.agentId,
      channel,
    );
    if (!found) return { state: 'none' };
    if (found.archived) return { state: 'named' };
    const since = await this.proofsBegan();
    if (found.createdAt.getTime() >= since.getTime()) return { state: 'named' };
    const now = Date.now();
    const open =
      now < since.getTime() + SHARE_LEGACY_DOOR_DAYS * DAY_MS &&
      now - found.lastMessageAt.getTime() < SHARE_LEGACY_RECENT_DAYS * DAY_MS;
    return open
      ? { state: 'open', conversationId: found.id }
      : { state: 'shut' };
  }

  /** A new visitor: a row for the hash and a name the server makes up. */
  private async begin(
    link: IShareLinkData,
    proofHash: string,
  ): Promise<string> {
    const channel = `${SHARE_CLIENT_PREFIX}${randomBytes(
      SHARE_CHANNEL_BYTES,
    ).toString('base64url')}`;
    try {
      const made = await this.visitors.create({
        linkId: link.id,
        proofHash,
        channel,
        legacy: false,
      });
      return made.channel;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // The page's first requests go out together (the socket and the
      // transcript read); the one that lost the insert takes the winner's
      // conversation.
      const first = await this.visitors.findByProofHash(proofHash);
      if (!first) throw err;
      return first.channel;
    }
  }

  /**
   * The old id of a conversation from before the change is exchanged: the
   * proof presented beside it becomes the conversation's holder. One write,
   * and the table allows one holder per conversation, so of two exchanges
   * of the same id one wins and the other is told. A browser that already
   * has a row (`known`, case 5 of `admit`) moves it; any other gets one.
   *
   * Every exchange is one log line, and every one that lost is a warning:
   * the link, the row that holds the conversation and the time. Never the
   * id, which was a key until that line, and never the proof.
   */
  private async exchange(
    link: IShareLinkData,
    legacyId: string,
    proofHash: string,
    channel: string,
    known?: IShareVisitorData,
  ): Promise<string> {
    let holder: IShareVisitorData;
    try {
      holder = known
        ? await this.visitors.claim(known.id, channel)
        : await this.visitors.create({
            linkId: link.id,
            proofHash,
            channel,
            legacy: true,
          });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      if (!known) {
        // This browser asked twice at once, and its row is there.
        const mine = await this.visitors.findByProofHash(proofHash);
        if (mine) return mine.channel;
      }
      // Another exchange of the same id won.
      const winner = await this.visitors.findByChannel(link.id, channel);
      if (winner) this.warnPresentedAgain(link.id, winner.id);
      // A browser with a conversation of its own keeps it.
      if (known) return known.channel;
      throw this.refuseVisitor(ShareLinkErrorCodes.VisitorReplaced);
    }

    // Into memory before anyone is told: a handshake that asks from now on
    // knows, whatever the listeners do.
    const exchange: IShareLegacyExchange = {
      agentId: link.agentId,
      channel,
      legacyId,
    };
    this.exchanged.set(exchangeKey(link.agentId, legacyId), {
      linkId: link.id,
      visitorId: holder.id,
    });
    for (const listener of [...this.exchangeListeners]) {
      try {
        listener(exchange);
      } catch (err) {
        this.logger.warn(
          `A listener of a share exchange failed: agentId=${link.agentId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    this.logger.log(
      `Share conversation from before the change taken with its old id, which opens nothing from now on: linkId=${link.id} visitorId=${holder.id} at=${new Date().toISOString()}`,
    );
    return channel;
  }

  /**
   * An old id that was exchanged was presented again: by an old page of the
   * same visitor, or by somebody else who has the name. One of the two was
   * or will be refused, so it is a warning, and it names what the line of
   * the exchange named: to give the conversation to the other one, an
   * operator deletes that row.
   */
  private warnPresentedAgain(linkId: string, visitorId: string): void {
    this.logger.warn(
      `Share conversation's old id presented again after it was exchanged, not taken: linkId=${linkId} visitorId=${visitorId} at=${new Date().toISOString()}`,
    );
  }

  /**
   * Case 2 of `admit`: the old page's value has a row of its own, and the
   * row moves to the proof the new page presents. Null when it has none.
   */
  private async moveToProof(
    agentId: string,
    legacyId: string,
    proofHash: string,
  ): Promise<string | null> {
    const carried = await this.visitors.findByProofHash(
      hashProof(agentId, legacyId),
    );
    if (!carried) return null;
    try {
      await this.visitors.rekey(carried.id, proofHash);
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // The proof has a row already: another request of this browser began
      // one in the meantime. That conversation is the proof's.
      const mine = await this.visitors.findByProofHash(proofHash);
      if (!mine) throw err;
      return mine.channel;
    }
    return carried.channel;
  }

  /** The conversation of a known visitor, noting now and then that they
   *  came (`SEEN_EVERY_MS`). */
  private seen(visitor: IShareVisitorData): string {
    const last = Date.parse(visitor.lastSeenAt);
    if (!(Date.now() - last < SEEN_EVERY_MS)) {
      // Not awaited and never fatal: it is a note for a later clean-up.
      void this.visitors.touch(visitor.id, new Date()).catch(() => undefined);
    }
    return visitor.channel;
  }

  /** When this installation began asking visitors for a proof. */
  private async proofsBegan(): Promise<Date> {
    this.proofsSince ??= this.visitors.proofsSince();
    try {
      return await this.proofsSince;
    } catch (err) {
      // Not remembered: the next request asks again.
      this.proofsSince = undefined;
      throw err;
    }
  }

  /** Whether a tab from before the release may still present the old id
   *  alone (`SHARE_LEGACY_TAB_HOURS`). */
  private async legacyTabOpen(): Promise<boolean> {
    const since = await this.proofsBegan();
    return (
      Date.now() < since.getTime() + SHARE_LEGACY_TAB_HOURS * 60 * 60 * 1000
    );
  }

  /** Whether the days since the release are not over yet. The conversation
   *  has its own conditions on top (`legacyDoorFor`). */
  private async legacyDoorOpen(): Promise<boolean> {
    const since = await this.proofsBegan();
    return Date.now() < since.getTime() + SHARE_LEGACY_DOOR_DAYS * DAY_MS;
  }

  private refuseVisitor(
    code: keyof typeof ShareVisitorRefusals,
  ): ForbiddenException {
    return new ForbiddenException({
      code,
      message: ShareVisitorRefusals[code],
    });
  }

  /**
   * Share and Regenerate differ in one bit: whether an *active* link is left
   * alone (Share is idempotent) or rotated (Regenerate always mints).
   * Everything else — create the first row, revive a revoked one — is shared.
   *
   * `agentId` is unique in the database, so two console users pressing Share
   * at the same moment race on the INSERT; the loser gets P2002 and re-reads
   * instead of surfacing a 500 on a button that is meant to be idempotent.
   */
  private async ensureLink(
    agentId: string,
    userId: string,
    rotateWhenActive: boolean,
  ): Promise<IShareLinkState> {
    const existing = await this.gateway.findByAgent(agentId);
    if (existing)
      return this.settle(existing, agentId, userId, rotateWhenActive);

    try {
      return this.toState(
        await this.gateway.create({ agentId, token: this.mint(), userId }),
      );
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const winner = await this.gateway.findByAgent(agentId);
      if (!winner) throw err;
      return this.settle(winner, agentId, userId, rotateWhenActive);
    }
  }

  private async settle(
    link: IShareLinkData,
    agentId: string,
    userId: string,
    rotateWhenActive: boolean,
  ): Promise<IShareLinkState> {
    if (!rotateWhenActive && !link.revokedAt) return this.toState(link);
    return this.toState(
      await this.gateway.rotate(agentId, this.mint(), userId),
    );
  }

  /** `sl_` + 32 random bytes base64url — 43 chars after the prefix, ~256 bits
   *  (FR-003). Same recipe as ApiKeyService, minus the hashing: the owner must
   *  be able to reopen the panel and read the link back (research.md R1). */
  private mint(): string {
    return `${SHARE_TOKEN_PREFIX}${randomBytes(SHARE_TOKEN_BYTES).toString(
      'base64url',
    )}`;
  }

  private async requireAgent(agentId: string): Promise<void> {
    const agent = await this.agents.findById(agentId);
    if (!agent) throw new NotFoundException('Agent not found');
  }

  private notFound(): NotFoundException {
    return new NotFoundException({ code: ShareLinkErrorCodes.NotFound });
  }

  /** The token is exposed only while the link is active — a revoked token is
   *  dead and must never be shown again, let alone reused. */
  private toState(link: IShareLinkData | null): IShareLinkState {
    if (!link) {
      return {
        active: false,
        token: null,
        createdAt: null,
        revokedAt: null,
        rotatedAt: null,
        rotationCount: 0,
      };
    }
    const active = link.revokedAt === null;
    return {
      active,
      token: active ? link.token : null,
      createdAt: link.createdAt,
      revokedAt: link.revokedAt,
      rotatedAt: link.rotatedAt,
      rotationCount: link.rotationCount,
    };
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How often, at most, a visitor's row is told that they came. The check
 * runs on every request and every socket message, and a write on each would
 * turn every read of a conversation into a write. An hour is far finer than
 * its one reader needs: a clean-up of rows nobody returned to counts in
 * weeks.
 */
const SEEN_EVERY_MS = 60 * 60 * 1000;

/**
 * How long a visitor row is kept after the visitor last came. The row is what
 * ties a browser's proof to its conversation, and every new proof writes one,
 * so a table nobody prunes grows with every page load. After 90 days of
 * silence the row goes: the transcript stays where it is, and the same
 * browser would begin a new conversation. The doors for ids from before the
 * proof are days long, so no row this old still guards one.
 */
export const SHARE_VISITOR_RETENTION_DAYS = 90;

/** Retention is a matter of days; so is the prune. */
const VISITOR_PRUNE_EVERY_MS = DAY_MS;

/**
 * What is stored of a proof. Plain SHA-256, with no salt and no slow
 * function, on purpose: a proof is 132 random bits and not something a
 * person chose, so there is no dictionary to try against the table. The
 * agent's id is hashed in so that one browser value gives unrelated rows on
 * two agents, and a row copied from one agent's link matches nothing on
 * another's.
 */
function hashProof(agentId: string, presented: string): string {
  return createHash('sha256')
    .update(`${agentId}:${presented}`)
    .digest('base64url');
}

/** Key of the in-memory set of exchanged ids. NUL cannot be in either part. */
function exchangeKey(agentId: string, legacyId: string): string {
  return `${agentId}\u0000${legacyId}`;
}

/** Prisma's unique-constraint code, matched structurally so the domain layer
 *  keeps its distance from `@prisma/client`. */
function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'P2002';
}
