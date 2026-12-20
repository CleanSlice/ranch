import { originAllowed } from '#/agent/agent/domain/origin';

/**
 * Which browser origins may call this API (CLEAN-228, RANCH-79).
 *
 * One answer for the two places that ask: CORS, which decides whether a
 * page may READ an answer, and the cross-site check
 * (`crossSiteWrite.ts`), which decides whether a page on another site may
 * WRITE at all. They used to be one inline function in `main.ts` that only
 * CORS could reach; two copies would drift, and the copy that drifted would
 * be the one that lets a request in.
 *
 * An origin is allowed for a request when:
 *   1. it is in the static list, `CORS_ORIGIN` (the consoles); or
 *   2. the request is for `/api/agent/:agentId/...` and the origin is in
 *      that agent's own allowed origins, the list the operator edits in the
 *      Access block of the agent and the one the chat socket's handshake
 *      already enforces. Without it the widget's socket would connect and
 *      its HTTP calls would not: a customer's site can never be in the
 *      static list.
 */

/** The one thing asked of the agent gateway. */
export interface IAgentOriginSource {
  findById(
    id: string,
  ): Promise<{ allowedOrigins?: string[] | null } | null | undefined>;
}

/** `CORS_ORIGIN` as a list: comma-separated, blanks dropped. */
export function parseOriginList(raw: string | undefined): string[] {
  return (
    raw
      ?.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean) ?? []
  );
}

const AGENT_ROUTE = /^\/api\/agent\/([^/?#]+)/;

/**
 * An agent's origins are kept this long, so transcript polling and
 * preflights do not read the agent row each time. Well under any realistic
 * time between editing the list and trying again.
 */
const AGENT_ORIGINS_TTL_MS = 30_000;

/**
 * The most agents remembered at once. The key comes from the path of a
 * request nobody has authenticated, so without a ceiling a caller could
 * grow the map one made-up id at a time. Far above the agents of any
 * installation; when it is reached the map is emptied and fills again.
 */
const AGENT_ORIGINS_MAX = 2_000;

export class AllowedOrigins {
  private readonly agentOrigins = new Map<
    string,
    { origins: string[]; exp: number }
  >();

  constructor(
    private readonly staticOrigins: readonly string[],
    private readonly agents: IAgentOriginSource,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /**
   * Whether a list is configured at all. With `CORS_ORIGIN` empty (a run
   * from source) every origin is reflected by CORS and there is nothing to
   * check a write against.
   */
  get configured(): boolean {
    return this.staticOrigins.length > 0;
  }

  /** Whether `origin` may call the route at `url` (path, query allowed). */
  async allows(origin: string, url: string): Promise<boolean> {
    if (this.staticOrigins.includes(origin)) return true;
    const match = AGENT_ROUTE.exec(url);
    if (!match) return false;
    let agentId: string;
    try {
      agentId = decodeURIComponent(match[1]);
    } catch {
      // A path that is not valid percent-encoding names no agent.
      return false;
    }
    return this.agentAllows(agentId, origin);
  }

  private async agentAllows(agentId: string, origin: string): Promise<boolean> {
    const now = this.now();
    const cached = this.agentOrigins.get(agentId);
    if (cached && cached.exp > now) {
      return originAllowed(cached.origins, origin);
    }
    const agent = await this.agents.findById(agentId).catch(() => null);
    const origins = agent?.allowedOrigins ?? [];
    if (this.agentOrigins.size >= AGENT_ORIGINS_MAX) this.agentOrigins.clear();
    this.agentOrigins.set(agentId, {
      origins,
      exp: now + AGENT_ORIGINS_TTL_MS,
    });
    return originAllowed(origins, origin);
  }
}
