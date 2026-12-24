// What the store records about a conversation's turn (CLEAN-285): when it
// began, whether the agent took it, the steps it reported, and what is left
// when it ends. `utils/turnPhase.ts` folds these facts into the one phase
// the agent header and the list show; this proves the facts are the right
// ones at every frame. The store itself runs here, as in
// bridle.reset.test.ts.

import { describe, expect, test } from "bun:test";
import { computed, markRaw, ref } from "vue";
import { createPinia, defineStore, setActivePinia } from "pinia";

import type {
  IBridleChannelEvents,
  IBridleConversation,
  IBridleSendAck,
} from "../domain/bridle.types";
import { turnPhase } from "../utils/turnPhase";

interface ISent {
  text: string;
  answer: (ack: IBridleSendAck) => void;
}
interface IWire {
  events: IBridleChannelEvents;
  sent: ISent[];
}

const wires: Record<string, IWire[]> = {};
/** What the store asked the server to do with a held change, in order. */
const answers: string[] = [];
/** The next answer is refused, as for a viewer who does not manage the agent. */
let refuseNext = false;

const service = {
  openChannel(agentId: string, _auth: unknown, events: IBridleChannelEvents) {
    const wire: IWire = { events, sent: [] };
    (wires[agentId] ??= []).push(wire);
    return {
      send(text: string) {
        return new Promise<IBridleSendAck>((answer) => {
          wire.sent.push({ text, answer });
        });
      },
      reconnect() {},
      close() {},
    };
  },
  async answerProposal(_agentId: string, _proposalId: string, answer: string) {
    answers.push(answer);
    if (refuseNext) {
      refuseNext = false;
      throw new Error("You do not manage this agent");
    }
  },
  async transcriptPage() {
    return { messages: [], nextCursor: null, hasMore: false };
  },
};

const user = { id: "u1", role: "User" };
const auth = {
  accessToken: "token",
  get user() {
    return user;
  },
  async ensureFresh() {
    return true;
  },
  hasRole(...required: string[]) {
    return required.some((r) => r === user.role);
  },
};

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
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    locks: {
      async request(
        _name: string,
        _options: unknown,
        task: (lock: object | null) => Promise<void>,
      ) {
        await task({});
      },
    },
  },
});

const OWN_INSTANCE = "./bridle?turn";
const { useBridleStore } = (await import(
  OWN_INSTANCE
)) as typeof import("./bridle");

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let agents = 0;
let seq = 0;

/** A store with one chat open, connected, and the agent on the hub. */
async function open() {
  const agentId = `agent-turn-${++agents}`;
  stored.clear();
  seq = 0;
  setActivePinia(createPinia());
  const store = useBridleStore();
  const conv: IBridleConversation = { key: agentId, agentId };
  await store.acquire(conv);
  const wire = wires[agentId][wires[agentId].length - 1];
  wire.events.onConnected();
  wire.events.onWelcome({ clientId: "u1", seq: 0 });
  store.hydrate(conv);
  wire.events.onAgentStatus(true, null);
  await settle();
  return { store, conv, wire, key: agentId };
}

const phaseOf = (store: ReturnType<typeof useBridleStore>, key: string) =>
  turnPhase(store.turnFactsFor(key), Date.now()).phase;

/** The frames of a turn, as the hub sends them. */
function frames(wire: IWire) {
  return {
    typing: () => wire.events.onTyping(++seq),
    step: (id: string, label: string, state: "active" | "done") =>
      wire.events.onThinking({
        turnId: "t1",
        step: { id, label, state },
        ts: Date.now(),
        seq: ++seq,
      } as never),
    done: () =>
      wire.events.onThinking({ turnId: "t1", done: true, ts: Date.now(), seq: ++seq } as never),
    stream: (text: string) =>
      wire.events.onStream({ messageId: "m1", text, ts: Date.now(), seq: ++seq }, false),
    streamEnd: (text: string) =>
      wire.events.onStream({ messageId: "m1", text, ts: Date.now(), seq: ++seq }, true),
  };
}

describe("a conversation this browser has open", () => {
  test("is known to be open here, and stops being so when its channel is dropped", async () => {
    const { store, key } = await open();
    expect(store.isOpenHere(key)).toBe(true);
    expect(store.isOpenHere("some-other-agent")).toBe(false);
    store.resetForAccount();
    expect(store.isOpenHere(key)).toBe(false);
  });

  test("with nothing sent has no turn", async () => {
    const { store, key } = await open();
    const facts = store.turnFactsFor(key);
    expect(facts.startedAt).toBe(null);
    expect(facts.tookTurn).toBe(false);
    expect(phaseOf(store, key)).toBe("idle");
  });
});

describe("a turn, frame by frame", () => {
  test("the clock starts at the send, before the agent has the message", async () => {
    const { store, conv, key } = await open();
    const before = Date.now();

    expect(store.submit(conv, "hello", null)).toBe("sent");

    const facts = store.turnFactsFor(key);
    expect(facts.startedAt !== null && facts.startedAt >= before).toBe(true);
    expect(facts.delivery).toBe("sending");
    expect(facts.tookTurn).toBe(false);
    expect(phaseOf(store, key)).toBe("sending");
  });

  test("delivered and nothing back yet: waiting", async () => {
    const { store, conv, wire, key } = await open();
    store.submit(conv, "hello", null);
    wire.sent[0].answer({ status: "accepted", messageId: "x", ts: Date.now() } as never);
    await settle();

    expect(store.turnFactsFor(key).delivery).toBe(null);
    expect(phaseOf(store, key)).toBe("waiting");
  });

  test("typing says the agent took the turn, and does not move its start", async () => {
    const { store, conv, wire, key } = await open();
    store.submit(conv, "hello", null);
    wire.sent[0].answer({ status: "accepted", messageId: "x", ts: Date.now() } as never);
    await settle();
    const started = store.turnFactsFor(key).startedAt;

    frames(wire).typing();

    const facts = store.turnFactsFor(key);
    expect(facts.tookTurn).toBe(true);
    expect(facts.startedAt).toBe(started);
    expect(phaseOf(store, key)).toBe("waiting");
  });

  test("steps are this turn's own, in order, finished or not", async () => {
    const { store, conv, wire, key } = await open();
    store.submit(conv, "hello", null);
    wire.sent[0].answer({ status: "accepted", messageId: "x", ts: Date.now() } as never);
    await settle();
    const f = frames(wire);

    f.typing();
    f.step("s1", "Searching the knowledge base", "active");
    expect(store.turnFactsFor(key).steps).toEqual([
      { label: "Searching the knowledge base", done: false },
    ]);
    expect(phaseOf(store, key)).toBe("step");

    f.step("s1", "Searching the knowledge base", "done");
    f.step("s2", "Reading documents", "active");
    expect(store.turnFactsFor(key).steps).toEqual([
      { label: "Searching the knowledge base", done: true },
      { label: "Reading documents", done: false },
    ]);
  });

  test("arriving text is writing; the end leaves a receipt with the steps", async () => {
    const { store, conv, wire, key } = await open();
    store.submit(conv, "hello", null);
    wire.sent[0].answer({ status: "accepted", messageId: "x", ts: Date.now() } as never);
    await settle();
    const f = frames(wire);
    f.typing();
    f.step("s1", "Searching the knowledge base", "active");
    f.step("s1", "Searching the knowledge base", "done");

    f.stream("Moved");
    expect(store.turnFactsFor(key).streaming).toBe(true);
    expect(phaseOf(store, key)).toBe("writing");

    f.streamEnd("Moved the booking.");
    f.done();
    const facts = store.turnFactsFor(key);
    expect(facts.answering).toBe(false);
    expect(facts.streaming).toBe(false);
    const view = turnPhase(facts, Date.now());
    expect(view.phase).toBe("done");
    expect(view.stepsDone).toBe(1);
    expect(view.endedAt !== null).toBe(true);
  });

  test("the next send begins a new turn: its own clock, its own steps", async () => {
    const { store, conv, wire, key } = await open();
    store.submit(conv, "first", null);
    wire.sent[0].answer({ status: "accepted", messageId: "x", ts: Date.now() } as never);
    await settle();
    const f = frames(wire);
    f.typing();
    f.step("s1", "Searching the knowledge base", "active");
    f.step("s1", "Searching the knowledge base", "done");
    f.streamEnd("Answer one.");
    f.done();
    expect(phaseOf(store, key)).toBe("done");

    store.submit(conv, "second", null);

    const facts = store.turnFactsFor(key);
    expect(facts.steps).toEqual([]);
    expect(facts.tookTurn).toBe(false);
    expect(phaseOf(store, key)).toBe("sending");
  });
});

describe("a turn that fell silent", () => {
  test("is never called done while the transcript is asked how it ended", async () => {
    const { store, conv, wire, key } = await open();
    store.submit(conv, "hello", null);
    wire.sent[0].answer({ status: "accepted", messageId: "x", ts: Date.now() } as never);
    await settle();

    const real = globalThis.setTimeout;
    let giveUp: () => void = () => {};
    globalThis.setTimeout = ((run: () => void, ms?: number) => {
      if (ms !== 75_000) return real(run, ms);
      giveUp = run;
      return 0;
    }) as never;
    frames(wire).typing();
    globalThis.setTimeout = real;

    giveUp();
    expect(phaseOf(store, key) === "done").toBe(false);
    await settle();
    expect(phaseOf(store, key)).toBe("unfinished");
  });
});

describe("a turn this view did not send", () => {
  test("gets a clock from its first frame", async () => {
    const { store, wire, key } = await open();
    expect(store.turnFactsFor(key).startedAt).toBe(null);

    frames(wire).typing();

    const facts = store.turnFactsFor(key);
    expect(facts.startedAt !== null).toBe(true);
    expect(facts.tookTurn).toBe(true);
    expect(phaseOf(store, key)).toBe("waiting");
  });

  test("a closing frame alone leaves no receipt: it may be a replay", async () => {
    const { store, wire, key } = await open();

    frames(wire).done();

    expect(store.turnFactsFor(key).startedAt).toBe(null);
    expect(phaseOf(store, key)).toBe("idle");
  });
});

describe("the server's knowledge of the start", () => {
  test("moves the start back, never forward", async () => {
    const { store, wire, key } = await open();
    frames(wire).typing();
    const local = store.turnFactsFor(key).startedAt ?? 0;

    store.seedTurnStart(key, local - 20_000);
    expect(store.turnFactsFor(key).startedAt).toBe(local - 20_000);

    store.seedTurnStart(key, local);
    expect(store.turnFactsFor(key).startedAt).toBe(local - 20_000);
  });
});

describe("a request for a decision", () => {
  test("is counted while it is pending and not after", async () => {
    const { store, wire, key } = await open();
    wire.events.onProposal(
      {
        id: "p1",
        status: "pending",
        path: "notes.md",
        summary: "Add a line",
        createdAt: new Date().toISOString(),
      } as never,
      ++seq,
    );
    expect(store.turnFactsFor(key).pendingRequests).toBe(1);

    wire.events.onProposalUpdate(
      { proposalId: "p1", status: "applied", actedAt: Date.now(), reason: null } as never,
      ++seq,
    );
    expect(store.turnFactsFor(key).pendingRequests).toBe(0);
  });
});

describe("leaving and starting over", () => {
  test("a reset forgets the turn", async () => {
    const { store, conv, wire, key } = await open();
    store.submit(conv, "hello", null);
    frames(wire).typing();

    wire.events.onReset(++seq);

    expect(store.turnFactsFor(key).startedAt).toBe(null);
    expect(phaseOf(store, key)).toBe("idle");
  });

  test("an account change forgets every turn", async () => {
    const { store, conv, key } = await open();
    store.submit(conv, "hello", null);

    store.resetForAccount();

    expect(store.turnFactsFor(key).startedAt).toBe(null);
  });
});

describe("answering a held change", () => {
  const held = (id: string) =>
    ({
      id,
      agentId: "agent-target",
      agentName: "Front Desk",
      kind: "single",
      status: "pending",
      path: "notes.md",
      createdAt: new Date().toISOString(),
    }) as never;
  const statusOf = (store: ReturnType<typeof useBridleStore>, key: string) =>
    store.messagesFor(key).find((m) => m.proposal)?.proposal?.status;

  test("the facts name the agent the request is about", async () => {
    const { store, wire, key } = await open();
    wire.events.onProposal(held("p1"), ++seq);
    expect(store.turnFactsFor(key).requestAgentId).toBe("agent-target");
  });

  test("confirming flips the card at once and tells the server", async () => {
    const { store, conv, wire, key } = await open();
    answers.length = 0;
    wire.events.onProposal(held("p1"), ++seq);

    const asked = store.answerProposal(conv, "p1", "apply");
    expect(statusOf(store, key)).toBe("applied");
    expect(store.isAnsweringProposal("p1")).toBe(true);

    expect(await asked).toBe(true);
    expect(answers).toEqual(["apply"]);
    expect(store.isAnsweringProposal("p1")).toBe(false);
    expect(store.turnFactsFor(key).pendingRequests).toBe(0);
  });

  test("declining skips it", async () => {
    const { store, conv, wire, key } = await open();
    answers.length = 0;
    wire.events.onProposal(held("p1"), ++seq);

    expect(await store.answerProposal(conv, "p1", "skip")).toBe(true);
    expect(answers).toEqual(["skip"]);
    expect(statusOf(store, key)).toBe("skipped");
  });

  test("a refusal puts the card back and keeps the server's words", async () => {
    const { store, conv, wire, key } = await open();
    wire.events.onProposal(held("p1"), ++seq);
    refuseNext = true;

    expect(await store.answerProposal(conv, "p1", "apply")).toBe(false);

    expect(statusOf(store, key)).toBe("pending");
    expect(store.proposalRefusalFor(key)).toBe("You do not manage this agent");
    expect(store.turnFactsFor(key).pendingRequests).toBe(1);

    store.dismissProposalRefusal(conv);
    expect(store.proposalRefusalFor(key)).toBe(null);
  });

  test("the hub's own word wins over a guess that was refused", async () => {
    const { store, conv, wire, key } = await open();
    wire.events.onProposal(held("p1"), ++seq);
    refuseNext = true;

    const asked = store.answerProposal(conv, "p1", "apply");
    // Somebody else skipped it in the meantime; the hub says so.
    wire.events.onProposalUpdate(
      { proposalId: "p1", status: "skipped", actedAt: Date.now(), reason: null } as never,
      ++seq,
    );
    await asked;

    expect(statusOf(store, key)).toBe("skipped");
  });

  test("a change that is no longer pending is not answered twice", async () => {
    const { store, conv, wire } = await open();
    answers.length = 0;
    wire.events.onProposal(held("p1"), ++seq);
    await store.answerProposal(conv, "p1", "apply");

    expect(await store.answerProposal(conv, "p1", "skip")).toBe(false);
    expect(answers).toEqual(["apply"]);
  });
});

describe("another go at a turn that was not finished", () => {
  test("sends the person's last message again, as a new message", async () => {
    const { store, conv, wire, key } = await open();
    store.submit(conv, "run the report", null);
    wire.sent[0].answer({ status: "accepted", messageId: "x", ts: Date.now() } as never);
    await settle();
    const f = frames(wire);
    f.typing();
    f.streamEnd("partial");
    f.done();

    expect(store.retryTurn(conv)).toBe(true);

    expect(wire.sent.map((s) => s.text)).toEqual(["run the report", "run the report"]);
    expect(phaseOf(store, key)).toBe("sending");
  });

  test("does nothing while a turn is still open, or with nothing to send", async () => {
    const { store, conv } = await open();
    expect(store.retryTurn(conv)).toBe(false);
    store.submit(conv, "hello", null);
    expect(store.retryTurn(conv)).toBe(false);
  });
});
