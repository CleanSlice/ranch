// The composer's draft in the store (CLEAN-285): what an operator typed and
// did not send belongs to the conversation, comes back after the composer
// was mounted again and after a reload, is gone once it went somewhere or the
// conversation started over, and never follows a person to another account.
// The store runs here as in bridle.queue.test.ts: what it imports from the
// network and from other slices is replaced first, and it is loaded after.
// Twin of app's `bridle.draft.test.ts`.

import { describe, expect, mock, test } from "bun:test";
import { createPinia, setActivePinia } from "pinia";
import { DRAFT_MAX, DRAFT_WRITE_MS } from "../utils/composerDraft";

class FakeSocket {
  connected = false;
  private handlers: Record<string, ((data?: unknown) => void)[]> = {};
  on(event: string, handler: (data?: unknown) => void) {
    (this.handlers[event] ??= []).push(handler);
    return this;
  }
  fire(event: string, data?: unknown) {
    if (event === "connect") this.connected = true;
    for (const handler of this.handlers[event] ?? []) handler(data);
  }
  timeout() {
    return { emit() {} };
  }
  emit() {}
  connect() {}
  disconnect() {
    this.connected = false;
  }
  removeAllListeners() {}
}

const sockets: FakeSocket[] = [];
let user: { id: string; roles: string[] } | null = {
  id: "u1",
  roles: ["OWNER"],
};
const auth = {
  accessToken: "token",
  get user() {
    return user;
  },
  async ensureFresh() {
    return true;
  },
  async refresh() {
    return true;
  },
  endSession() {},
};

mock.module("socket.io-client", () => ({
  io: () => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  },
}));
mock.module("#auth/stores/auth", () => ({ useAuthStore: () => auth }));
mock.module("#auth/utils/authedFetch", () => ({
  authedFetch: async () => new Response("{}", { status: 200 }),
  authedXhrHeaders: () => ({}),
  ensureFreshToken: async () => true,
}));
mock.module("#agentFile/stores/fileProposal", () => ({
  useFileProposalStore: () => ({
    upsert() {},
    upsertMany() {},
    applyUpdate() {},
  }),
}));

/** The browser's storage, as far as the store uses it. */
const stored = new Map<string, string>();
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    },
    addEventListener() {},
  },
});

const { bridleKey, useBridleStore } = await import("./bridle");

/** Longer than the pause the store waits for before it writes. */
const afterWrite = () =>
  new Promise<void>((resolve) => setTimeout(resolve, DRAFT_WRITE_MS + 60));

let agents = 0;
const nextKey = () => bridleKey(`agent-draft-${++agents}`, "admin");

/**
 * A page loaded fresh as `id`; storage is kept when `keep` is set. What the
 * module remembers between stores (which drafts it has read) is forgotten
 * the way a reload forgets it.
 */
function fresh(id = "u1", keep = false) {
  user = { id, roles: ["OWNER"] };
  if (!keep) stored.clear();
  setActivePinia(createPinia());
  const store = useBridleStore();
  store.resetForAccount();
  return store;
}

describe("what is typed and not sent", () => {
  test("is the conversation's: it is still there for the next composer", () => {
    const store = fresh();
    const key = nextKey();

    expect(store.loadComposing(key)).toBe("");
    store.setComposing(key, "half a thought");

    expect(store.loadComposing(key)).toBe("half a thought");
  });

  test("each conversation keeps its own", () => {
    const store = fresh();
    const a = nextKey();
    const b = nextKey();

    store.setComposing(a, "for a");
    store.setComposing(b, "for b");

    expect(store.loadComposing(a)).toBe("for a");
    expect(store.loadComposing(b)).toBe("for b");
  });

  test("is written to storage under the account, once the typing pauses", async () => {
    const store = fresh();
    const key = nextKey();

    store.setComposing(key, "h");
    store.setComposing(key, "hello");
    expect(stored.has(`bridle:draft:u1:${key}`)).toBe(false);

    await afterWrite();
    expect(stored.get(`bridle:draft:u1:${key}`)).toBe("hello");
  });

  test("survives a reload", () => {
    const key = nextKey();
    const before = fresh();
    before.setComposing(key, "before the reload");
    before.flushComposing(key);

    const after = fresh("u1", true);
    expect(after.loadComposing(key)).toBe("before the reload");
  });

  test("is cut at the cap", () => {
    const store = fresh();
    const key = nextKey();
    store.setComposing(key, "x".repeat(DRAFT_MAX + 10));
    expect(store.loadComposing(key).length).toBe(DRAFT_MAX);
  });
});

describe("a draft is gone", () => {
  test("once it went somewhere: nothing in the store, nothing in storage", async () => {
    const store = fresh();
    const key = nextKey();
    store.setComposing(key, "sent in a moment");

    store.clearComposing(key);
    await afterWrite();

    expect(store.loadComposing(key)).toBe("");
    expect(stored.has(`bridle:draft:u1:${key}`)).toBe(false);
  });

  test("when the conversation is reset from anywhere, and the composer is told", async () => {
    const store = fresh();
    const agentId = `agent-draft-${++agents}`;
    await store.connect("http://api.test", agentId);
    const socket = sockets[sockets.length - 1] as FakeSocket;
    socket.fire("connect");
    socket.fire("welcome", { clientId: "u1", seq: 0 });
    const key = store.conversation(agentId).key;
    store.setComposing(key, "for the old conversation");
    store.flushComposing(key);
    const before = store.composingResets[key] ?? 0;

    socket.fire("conversation_reset", { seq: 1 });

    expect(store.loadComposing(key)).toBe("");
    expect(stored.has(`bridle:draft:u1:${key}`)).toBe(false);
    expect(store.composingResets[key]).toBe(before + 1);
  });

  test("on New chat, but not what was typed for the new one meanwhile", async () => {
    const store = fresh();
    const agentId = `agent-draft-${++agents}`;
    await store.connect("http://api.test", agentId);
    const key = store.conversation(agentId).key;
    store.setComposing(key, "for the old conversation");

    const asked = store.startNewChat("http://api.test", agentId);
    // The operator is quicker than the request.
    store.setComposing(key, "first words of the new one");
    expect(await asked).toBe(true);

    expect(store.loadComposing(key)).toBe("first words of the new one");
  });

  test("on New chat, when nothing was typed since", async () => {
    const store = fresh();
    const agentId = `agent-draft-${++agents}`;
    await store.connect("http://api.test", agentId);
    const key = store.conversation(agentId).key;
    store.setComposing(key, "for the old conversation");

    expect(await store.startNewChat("http://api.test", agentId)).toBe(true);

    expect(store.loadComposing(key)).toBe("");
  });
});

describe("two people, one browser", () => {
  test("the next account is offered nothing, and the first finds its draft again", () => {
    const key = nextKey();
    const first = fresh("u1");
    first.setComposing(key, "mine");
    first.flushComposing(key);

    const second = fresh("u2", true);
    expect(second.loadComposing(key)).toBe("");

    const back = fresh("u1", true);
    expect(back.loadComposing(key)).toBe("mine");
  });

  test("an account change empties the store and leaves storage with its owner", () => {
    const key = nextKey();
    const store = fresh("u1");
    store.setComposing(key, "typed a moment before signing out");

    user = { id: "u2", roles: ["OWNER"] };
    store.resetForAccount();

    expect(store.loadComposing(key)).toBe("");
    expect(stored.get(`bridle:draft:u1:${key}`)).toBe(
      "typed a moment before signing out",
    );
    expect(stored.has(`bridle:draft:u2:${key}`)).toBe(false);
  });
});
