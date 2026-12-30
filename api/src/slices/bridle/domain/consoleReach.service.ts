import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { AgentPermissionService } from '#/agent/agent/domain/agentPermission.service';
import { accessSubject } from '#/user/agentAccess/domain/agentAccess.types';
import { SessionService } from '#/user/session/domain/session.service';
import type { UserRoleTypes } from '#/user/user/domain/user.types';
import type { IConsoleSession } from './chatIdentity';
import { originAllowed } from '#/agent/agent/domain/origin';

/** What the chat surface answers a console person for an agent they cannot use. */
export const CHAT_AGENT_NOT_FOUND = 'Agent not found';

/** The socket twin of it: the `code` of the `bridle_error` before the drop. */
export const CHAT_AGENT_NOT_FOUND_CODE = 'AGENT_NOT_FOUND';

/**
 * The access lists on the chat surface (CLEAN-231). One rule for the HTTP
 * message, attachment and transcript routes and for the browser socket:
 *
 * a console person whose role is Admin or User may talk to an agent only
 * when their lists reach it. Everybody else is not asked: the Owner, a share
 * visitor, an embed token, an anonymous visitor (FR-011). `session` is the
 * person's own console token as `consoleSessionOf` read it; null for all of
 * those others.
 *
 * For a person the lists apply to, an agent that does not exist is refused
 * the same way as one that is hidden, so the two cannot be told apart.
 */
@Injectable()
export class ConsoleReachService {
  constructor(
    private readonly access: AgentAccessService,
    @Inject(forwardRef(() => IAgentGateway))
    private readonly agents: IAgentGateway,
    private readonly permission: AgentPermissionService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * Whether this console session was ended (RANCH-79, FR-036): a sign-out,
   * a new password, a disabling, a new role, a deletion. Its access token
   * still verifies until it expires, and the chat surface verifies tokens by
   * itself, past the global guard, so it asks by itself too.
   *
   * A question of its own, apart from `live` and `admits`, because the
   * answer is a different one: not "Agent not found" but "this session has
   * ended", with the code a console renews on. Nobody without a console
   * session has one to end: null is never ended.
   *
   * Rejects with a 503 when the session can be checked neither in memory
   * nor in the database (`SessionService.wasEnded`).
   */
  async ended(session: IConsoleSession | null | undefined): Promise<boolean> {
    return session ? this.sessions.wasEnded(session.sid) : false;
  }

  /**
   * Whether this session is known as ended at this instant, from memory and
   * with nothing awaited. The last question of a socket's handshake, asked
   * in the same turn in which the socket takes its session: `ended` was
   * asked at the start, the handshake then waited for other answers, and a
   * session that ended in that wait is in memory by now (it is put there
   * before the listeners of `onSessionsEnded` are told). So an ending is
   * either seen by this question, or it comes after it and finds the socket.
   */
  knownEnded(session: IConsoleSession): boolean {
    return this.sessions.isEnded(session.sid);
  }

  /**
   * Called with the ids of console sessions that have just ended, so that
   * whoever holds their sockets open closes them: an open socket is a
   * request that never ends. Returns the function that stops listening.
   */
  onSessionsEnded(
    listener: (sessionIds: readonly string[]) => void,
  ): () => void {
    return this.sessions.onEnded(listener);
  }

  /**
   * Whether the person behind this session manages that agent (CLEAN-236):
   * what reading somebody else's conversation with it takes. Every Owner and
   * Admin used to read every conversation of every agent by being the client
   * `admin`; supervision is now a question about the agent. Nobody without a
   * console session manages anything here: not an embed token, whatever
   * roles it was minted with.
   */
  async manages(
    session: IConsoleSession | null | undefined,
    agentId: string,
  ): Promise<boolean> {
    if (!session) return false;
    if (!(await this.live(session))) return false;
    const managed = await this.permission.manageable(
      {
        kind: 'person',
        userId: session.userId,
        role: session.role as UserRoleTypes,
      },
      agentId,
    );
    return managed !== null;
  }

  /** The person the lists apply to behind this session, or null. */
  subjectOf(session: IConsoleSession | null | undefined) {
    if (!session) return null;
    return accessSubject({
      userId: session.userId,
      role: session.role as UserRoleTypes,
    });
  }

  /**
   * Whether the account behind a console session is there and enabled
   * (RANCH-8, FR-009), and the session itself was not ended (RANCH-79). A
   * console token outlives both until it expires; nothing that reads it as
   * a chat identity may. The callers that can say "this session has ended"
   * ask `ended` first; this is the floor under everything else.
   */
  async live(session: IConsoleSession): Promise<boolean> {
    if (await this.sessions.wasEnded(session.sid)) return false;
    return (await this.access.liveAccount(session.userId)) !== null;
  }

  /**
   * Whether this session may use the chat of that agent. A session whose
   * account is gone or disabled may not, the Owner's included: the rule is
   * one for everybody (RANCH-8).
   */
  async admits(
    session: IConsoleSession | null | undefined,
    agentId: string,
  ): Promise<boolean> {
    if (session && !(await this.live(session))) return false;
    return this.listsAdmit(this.subjectOf(session), agentId);
  }

  /**
   * `admits` for an account named by its id alone (RANCH-126): the account
   * that confirmed a messenger chat as its own, asked about on every message
   * of that chat. There is no session to have ended, and the role is the
   * one the account has now; the lists are asked as for a console message.
   * An account that is gone or disabled is not admitted.
   */
  async admitsAccount(userId: string, agentId: string): Promise<boolean> {
    const account = await this.access.liveAccount(userId);
    if (!account) return false;
    return this.listsAdmit(
      accessSubject({ userId: account.id, role: account.role }),
      agentId,
    );
  }

  /** The lists, for the person they apply to; nobody else is asked. */
  private async listsAdmit(
    subject: ReturnType<typeof accessSubject>,
    agentId: string,
  ): Promise<boolean> {
    if (!subject) return true;
    if (!(await this.access.reaches(subject, agentId))) return false;
    return (await this.agents.findById(agentId)) !== null;
  }

  /**
   * `admits`, from the address the browser is on (RANCH-85). When the lists
   * leave the agent out, a public agent asked from one of its allowed
   * addresses still admits a live session: its chat is open to anyone there,
   * and the same person signed out would be let in as an anonymous visitor.
   * It is how the landing's demo stays open to a person who signed up and
   * reaches no agent. An ended session or a removed account never is.
   */
  async admitsFrom(
    session: IConsoleSession | null | undefined,
    agentId: string,
    origin: unknown,
  ): Promise<boolean> {
    if (await this.admits(session, agentId)) return true;
    if (!session || typeof origin !== 'string' || !origin) return false;
    if (!(await this.live(session))) return false;
    const agent = await this.agents.findById(agentId);
    return !!(
      agent?.isPublic && originAllowed(agent.allowedOrigins ?? [], origin)
    );
  }

  /** The ids of a list this session reaches; everything for a non-subject. */
  async reached<T>(
    session: IConsoleSession | null | undefined,
    items: readonly T[],
    agentIdOf: (item: T) => string,
  ): Promise<T[]> {
    const reach = await this.access.reachableIds(this.subjectOf(session));
    return reach.filter(items, agentIdOf);
  }

  /**
   * Called when an account was deleted or disabled (RANCH-8); see
   * `AgentAccessService`. Either way everything it holds open is closed.
   */
  onRemoved(listener: (userId: string) => void): () => void {
    const stopRemoved = this.access.onRemoved(listener);
    const stopDisabled = this.access.onDisabled(listener);
    return () => {
      stopRemoved();
      stopDisabled();
    };
  }

  /** Called when an account's access changed; see `AgentAccessService`. */
  onChanged(listener: (userId: string) => void): () => void {
    return this.access.onChanged(listener);
  }
}
