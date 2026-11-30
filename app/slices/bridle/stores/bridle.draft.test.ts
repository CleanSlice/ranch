// The composer's draft in the store (CLEAN-285): what a person typed and did
// not send belongs to the conversation, comes back after the composer was
// taken off the screen and after a reload, is gone once it went somewhere or
// the conversation started over, and never follows a person to another
// account. The store itself runs here, as in bridle.reset.test.ts: what Nuxt
// would auto-import is put on `globalThis` first, and the store is loaded
// after.

import { describe, expect, test } from "bun:test";
import { computed, markRaw, ref } from "vue";
import { createPinia, defineStore, setActivePinia } from "pinia";

import type {
  IBridleChannelEvents,
  IBridleConversation,
  IBridleSendAck,
} from "../domain/bridle.types";
import { DRAFT_MAX, DRAFT_WRITE_MS } from "../utils/composerDraft";

interface IWire {
  events: IBridleChannelEvents;
}

const wires: Record<string, IWire[]> = {};

const service = {
  openChannel(agentId: string, _auth: unknown, events: IBridleChannelEvents) {
    const wire: IWire = { events };
    (wires[agentId] ??= []).push(wire);
    return {
      send() {
        return new Promise<IBridleSendAck>(() => {});
      },
      reconnect() {},
      close() {},
    };
  },
  async transcriptPage() {
    return { messages: [], nextCursor: null, hasMore: false };
  },
};

let user: { id: string; role: string } | null = { id: "u1", role: "User" };
const auth = {
  accessToken: "token",
  get user() {
    return user;
  },
  async ensureFresh() {
    return true;
  },
  hasRole(...required: string[]) {
    return required.some((r) => r === user?.role);
  },
};

/** The browser's storage, as far as the store uses it. */
const stored = new Map<string, string>();
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    },
  },
  ref,
  computed,
  markRaw,
  defineStore,
  useNuxtApp: () => ({ $bridleService: service }),
  useAuthStore: () => auth,
});

// An instance of the store module of its own: see bridle.reset.test.ts.
const OWN_INSTANCE = "./bridle?draft";
const { useBridleStore } = (await import(
  OWN_INSTANCE
)) as typeof import("./bridle");

/** Longer than the pause the store waits for before it writes. */
const afterWrite = () =>
  new Promise<void>((resolve) => setTimeout(resolve, DRAFT_WRITE_MS + 60));

let agents = 0;

/** A fresh store signed in as `id`; storage is kept when `keep` is set. */
function fresh(id = "u1", keep = false) {
  user = { id, role: "User" };
  if (!keep) stored.clear();
  setActivePinia(createPinia());
  return useBridleStore();
}

const nextAgent = () => `agent-draft-${++agents}`;

describe("what is typed and not sent", () => {
  test("is the conversation's: it is still there for the next composer", () => {
    const store = fresh();
    const key = nextAgent();

    expect(store.loadComposing(key)).toBe("");
    store.setComposing(key, "half a thought");

    // The composer was taken off the screen and mounted again.
    expect(store.loadComposing(key)).toBe("half a thought");
  });

  test("each conversation keeps its own", () => {
    const store = fresh();
    const a = nextAgent();
    const b = nextAgent();

    store.setComposing(a, "for a");
    store.setComposing(b, "for b");

    expect(store.loadComposing(a)).toBe("for a");
    expect(store.loadComposing(b)).toBe("for b");
  });

  test("is written to storage under the account, once the typing pauses", async () => {
    const store = fresh();
    const key = nextAgent();

    store.setComposing(key, "h");
    store.setComposing(key, "hello");
    expect(stored.has(`bridle:draft:u1:${key}`)).toBe(false);

    await afterWrite();
    expect(stored.get(`bridle:draft:u1:${key}`)).toBe("hello");
  });

  test("is written at once when the composer leaves the screen", () => {
    const store = fresh();
    const key = nextAgent();

    store.setComposing(key, "leaving now");
    store.flushComposing(key);

    expect(stored.get(`bridle:draft:u1:${key}`)).toBe("leaving now");
  });

  test("survives a reload: a new store reads it back", () => {
    const key = nextAgent();
    const before = fresh();
    before.setComposing(key, "before the reload");
    before.flushComposing(key);

    const after = fresh("u1", true);
    expect(after.loadComposing(key)).toBe("before the reload");
  });

  test("is cut at the cap", () => {
    const store = fresh();
    const key = nextAgent();
    store.setComposing(key, "x".repeat(DRAFT_MAX + 10));
    expect(store.loadComposing(key).length).toBe(DRAFT_MAX);
  });
});

describe("a draft is gone", () => {
  test("once it went somewhere: nothing in the store, nothing in storage", async () => {
    const store = fresh();
    const key = nextAgent();
    store.setComposing(key, "sent in a moment");

    store.clearComposing(key);
    await afterWrite();

    expect(store.loadComposing(key)).toBe("");
    expect(stored.has(`bridle:draft:u1:${key}`)).toBe(false);
  });

  test("when the box is emptied by hand", async () => {
    const store = fresh();
    const key = nextAgent();
    store.setComposing(key, "typed");
    store.flushComposing(key);

    store.setComposing(key, "");
    await afterWrite();

    expect(stored.has(`bridle:draft:u1:${key}`)).toBe(false);
  });

  test("when the conversation starts over, from this view or any other", async () => {
    const store = fresh();
    const agentId = nextAgent();
    const conv: IBridleConversation = { key: agentId, agentId };
    await store.acquire(conv);
    const wire = wires[agentId][wires[agentId].length - 1];
    wire.events.onConnected();
    wire.events.onWelcome({ clientId: "u1", seq: 0 });
    store.setComposing(agentId, "for the old conversation");
    store.flushComposing(agentId);
    const epoch = store.epochFor(agentId);

    wire.events.onReset(1);

    // The composer is mounted again (the epoch moved) and finds nothing.
    expect(store.epochFor(agentId)).toBe(epoch + 1);
    expect(store.loadComposing(agentId)).toBe("");
    expect(stored.has(`bridle:draft:u1:${agentId}`)).toBe(false);
  });
});

describe("two people, one browser", () => {
  test("the next account is offered nothing, and the first finds its draft again", () => {
    const key = nextAgent();
    const first = fresh("u1");
    first.setComposing(key, "mine");
    first.flushComposing(key);

    const second = fresh("u2", true);
    expect(second.loadComposing(key)).toBe("");

    const back = fresh("u1", true);
    expect(back.loadComposing(key)).toBe("mine");
  });

  test("an account change empties the store and leaves storage with its owner", () => {
    const key = nextAgent();
    const store = fresh("u1");
    store.setComposing(key, "typed a moment before signing out");

    // The auth store has changed hands already when the reset runs.
    user = { id: "u2", role: "User" };
    store.resetForAccount();

    expect(store.loadComposing(key)).toBe("");
    expect(stored.get(`bridle:draft:u1:${key}`)).toBe(
      "typed a moment before signing out",
    );
    expect(stored.has(`bridle:draft:u2:${key}`)).toBe(false);
  });

  test("with nobody signed in nothing is kept in storage", async () => {
    const key = nextAgent();
    const store = fresh("u1");
    user = null;

    store.setComposing(key, "typed with no account");
    await afterWrite();

    expect(stored.size).toBe(0);
  });
});

describe("the mark beside an agent with unsent text", () => {
  test("is there once the stored drafts have been read, and gone with the draft", () => {
    const a = nextAgent();
    const b = nextAgent();
    const before = fresh();
    before.setComposing(a, "left for later");
    before.flushComposing(a);

    // A new page: nothing is known until the list asks.
    const store = fresh("u1", true);
    expect(store.hasComposing(a)).toBe(false);

    store.primeComposing([a, b]);
    expect(store.hasComposing(a)).toBe(true);
    expect(store.hasComposing(b)).toBe(false);

    store.clearComposing(a);
    expect(store.hasComposing(a)).toBe(false);
  });

  test("blanks alone are not a draft", () => {
    const store = fresh();
    const key = nextAgent();
    store.setComposing(key, "   ");
    expect(store.hasComposing(key)).toBe(false);
  });
});
