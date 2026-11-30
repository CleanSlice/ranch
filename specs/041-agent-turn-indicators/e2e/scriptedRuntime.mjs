// CLEAN-285: agent runtimes with the model taken out, and a turn that moves
// only when it is told to.
//
//   node specs/041-agent-turn-indicators/e2e/scriptedRuntime.mjs
//
// One per seeded agent, like the runtimes of the 035 evidence, with one
// difference that is the point: a turn is a script of frames, and the next
// frame is sent when the control port says so. A browser check can therefore
// stop at every phase of a turn (waiting, a step, the next step, writing,
// done) and take a picture of it, instead of racing a timer.
//
// The message's text chooses the script:
//
//   #steps     typing, two steps, the answer in three pieces, the end
//   #many      typing, thirteen steps, a short answer, the end
//   #plain     typing, the answer in three pieces, the end (no steps)
//   #never     typing, one step that never finishes
//   #proposal  (the assistant) a step, a change to Front Desk's files held
//              for confirmation through the real tool, an answer, the end
//   #ask       a step in which Back Office is asked through the real
//              `ask_agent` tool (the frame does not wait for the answer;
//              Back Office gets a `#plain` turn of its own to play), then
//              the step ends, an answer, the end
//   anything else   answered at once with `echo: <text>`, as before
//
// Control port (E2E_CONTROL, loopback only):
//
//   GET  /turn?agent=A          { script, sent, left, frames }
//   POST /next    { agent }     send the next frame; { frame, left }
//   POST /run     { agent, delayMs }   send the rest, `delayMs` apart
//   POST /finish  { agent }     send the rest at once
//   POST /drop    { agent }     forget the turn without ending it
//   GET  /last-tool?agent=R     what the last tool call answered
//   GET  /received?agent=A      what the hub delivered, in order
//   POST /forget  { agent }     forget what was received
//   POST /offline { agent }     leave the hub
//   POST /online  { agent }     come back
//
// Starts with the environment of the API under test (README of the 035
// evidence). Nothing secret is printed.
import http from "node:http";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import {
  API,
  BRIDLE_API_KEY,
  CONTROL,
  REPO,
  io,
} from "../../035-tool-reconnect-chat-queue/evidence/lib.mjs";
import { AGENTS } from "../../035-tool-reconnect-chat-queue/evidence/seed.mjs";

const require = createRequire(path.join(REPO, "api/package.json"));
const jwt = require("jsonwebtoken");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const {
  StreamableHTTPClientTransport,
} = require("@modelcontextprotocol/sdk/client/streamableHttp.js");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ANSWER =
  "Moved Ivanov's booking to tomorrow, 10:30. The mechanic is free then, and the client has a confirmation.";

/** A step that starts, and the same step finished: two frames. */
const step = (id, label) => [
  { kind: "step", id, label, state: "active" },
  { kind: "step", id, label, state: "done" },
];

/** The answer arriving in three pieces, each carrying the whole text so far. */
const answer = (text) => {
  const a = Math.ceil(text.length / 3);
  return [
    { kind: "stream", text: text.slice(0, a) },
    { kind: "stream", text: text.slice(0, a * 2) },
    { kind: "stream_end", text },
  ];
};

/** A turn in which Back Office is asked `task` through the real tool. */
const asking = (task, peer = AGENTS.B.name) => [
  { kind: "typing" },
  { kind: "step", id: "k1", label: "Checking the workshop schedule", state: "active" },
  {
    kind: "tool",
    name: "ask_agent",
    wait: false,
    args: () => ({
      peer,
      task,
      reason: "Back Office keeps the workshop schedule",
    }),
  },
  { kind: "step", id: "k1", label: "Checking the workshop schedule", state: "done" },
  ...answer(ANSWER),
  { kind: "done" },
];

const SCRIPTS = {
  steps: () => [
    { kind: "typing" },
    ...step("s1", "Searching the knowledge base"),
    ...step("s2", "Reading documents"),
    ...answer(ANSWER),
    { kind: "done" },
  ],
  many: () => [
    { kind: "typing" },
    ...Array.from({ length: 13 }, (_, i) => step(`m${i + 1}`, `Checking record ${i + 1} of 13`)).flat(),
    ...answer("All thirteen records are consistent."),
    { kind: "done" },
  ],
  plain: () => [{ kind: "typing" }, ...answer(ANSWER)],
  // The assistant holds a change to another agent's file for confirmation:
  // a new file in Front Desk's workspace, proposed through the real tool.
  proposal: () => [
    { kind: "typing" },
    { kind: "step", id: "p1", label: "Preparing the change", state: "active" },
    {
      kind: "tool",
      name: "create_agent_file",
      args: () => ({
        agentId: AGENTS.A.id,
        path: `notes/e2e-${Date.now()}.md`,
        content: "Opening hours: 9 to 18.\n",
      }),
    },
    { kind: "step", id: "p1", label: "Preparing the change", state: "done" },
    ...answer("I have prepared the change. It waits for a confirmation."),
    { kind: "done" },
  ],
  // Front Desk hands a question to Back Office through the real tool. The
  // frame starts the call and does not wait for it: the question stays open
  // until Back Office's own `#plain` turn is played to its end, so a check
  // can look at the list and the map while it is.
  ask: () => asking("Is the mechanic free tomorrow at 10:30? #plain"),
  // The same, with a question Back Office answers at once: an exchange that
  // is over in a third of a second.
  askquick: () => asking("Is the mechanic free tomorrow at 10:30?"),
  // For a person who does not reach Back Office: the model of such a turn
  // only ever knows the peer as "Colleague 1".
  askmasked: () => asking("Is the mechanic free tomorrow at 10:30? #plain", "Colleague 1"),
  never: () => [
    { kind: "typing" },
    { kind: "step", id: "n1", label: "Running a long report", state: "active" },
  ],
};

function scriptOf(text) {
  const tag = /#([a-z]+)/.exec(text ?? "")?.[1];
  return tag && SCRIPTS[tag] ? tag : null;
}

class ScriptedRuntime {
  received = [];
  /** The turn in progress: { script, clientId, turnId, messageId, frames, sent }. */
  turn = null;

  constructor(agent) {
    this.agent = agent;
  }

  async connect() {
    this.socket = io(`${API}/ws/agent`, {
      transports: ["websocket"],
      auth: { apiKey: BRIDLE_API_KEY, agentId: this.agent.id },
      reconnection: true,
    });
    await new Promise((resolve, reject) => {
      this.socket.once("connect", resolve);
      this.socket.once("connect_error", reject);
    });
    this.socket.on("message", (msg) => void this.onMessage(msg));
    // "New chat" asks the runtime to push its files first; there are none.
    this.socket.on("sync", (msg) =>
      this.socket.emit("sync_done", { requestId: msg?.requestId, pushed: 0 }),
    );
    const ready = () =>
      this.socket.emit("tool_state", {
        phase: "ready",
        since: new Date().toISOString(),
        startedAt: new Date(Date.now() - 60_000).toISOString(),
        servers: [],
      });
    this.socket.on("connect", ready);
    ready();
  }

  /**
   * What a real runtime tells the conversation index after each message:
   * who spoke last, and when. The agent list reads 'a reply you have not
   * seen' and 'a turn that was not finished' off it.
   */
  report(clientId, role, text) {
    this.socket.emit("session_activity", {
      sessionKey: "bridle:" + clientId,
      channel: "bridle",
      externalUserId: clientId,
      eventId: randomUUID(),
      role,
      ts: Date.now(),
      preview: String(text ?? "").slice(0, 200),
    });
  }

  async onMessage(msg) {
    this.received.push({ clientId: msg.clientId, text: msg.text, at: Date.now() });
    this.report(msg.clientId, "user", msg.text);
    const script = scriptOf(msg.text);
    if (!script) {
      this.socket.emit("typing", { clientId: msg.clientId });
      await sleep(300);
      this.socket.emit("message", { clientId: msg.clientId, text: `echo: ${msg.text}` });
      this.report(msg.clientId, "assistant", `echo: ${msg.text}`);
      return;
    }
    this.turn = {
      script,
      clientId: msg.clientId,
      turnId: randomUUID(),
      messageId: randomUUID(),
      msg,
      frames: SCRIPTS[script](),
      sent: 0,
    };
  }

  /** Send the next frame of the turn; null when there is none left. */
  async next() {
    const turn = this.turn;
    if (!turn || turn.sent >= turn.frames.length) return null;
    const frame = turn.frames[turn.sent];
    turn.sent += 1;
    const base = { clientId: turn.clientId };
    if (frame.kind === "typing") {
      this.socket.emit("typing", base);
    } else if (frame.kind === "step") {
      this.socket.emit("thinking", {
        ...base,
        turnId: turn.turnId,
        step: { id: frame.id, label: frame.label, state: frame.state },
        ts: Date.now(),
      });
    } else if (frame.kind === "stream") {
      this.socket.emit("stream", { ...base, messageId: turn.messageId, text: frame.text });
    } else if (frame.kind === "stream_end") {
      this.socket.emit("stream_end", { ...base, messageId: turn.messageId, text: frame.text });
      this.report(turn.clientId, "assistant", frame.text);
    } else if (frame.kind === "tool") {
      this.lastTool = null;
      const call = this.tool(frame.name, frame.args(), turn.msg)
        .catch((err) => ({ error: err.message }))
        .then((result) => {
          this.lastTool = result;
        });
      // A call that is itself a wait (asking another agent) is left running.
      if (frame.wait !== false) await call;
    } else if (frame.kind === "done") {
      this.socket.emit("thinking", { ...base, turnId: turn.turnId, done: true, ts: Date.now() });
    }
    return frame;
  }

  /** Call a Ranch tool as this agent, for the person whose turn `msg` is. */
  async tool(name, args, msg) {
    const token = jwt.sign(
      {
        sub: `agent:${this.agent.id}`,
        email: `agent-${this.agent.id}@ranch.local`,
        roles: [this.agent.isAdmin ? "Owner" : "Agent"],
      },
      process.env.JWT_SECRET,
      { expiresIn: "5m" },
    );
    const client = new Client({ name: "e2e-scripted-runtime", version: "0.40.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${API}/mcp/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    try {
      const actor = msg?.acting?.token
        ? { kind: "person", token: msg.acting.token }
        : { kind: "guest" };
      const result = await client.callTool({
        name,
        arguments: args,
        _meta: { "ranch/actor": actor, "ranch/turn": { client: msg.clientId } },
      });
      const text = (result.content ?? []).map((c) => c.text ?? "").join("\n");
      try {
        return JSON.parse(text);
      } catch {
        return { text: text.slice(0, 300) };
      }
    } finally {
      await client.close().catch(() => {});
    }
  }

  left() {
    return this.turn ? this.turn.frames.length - this.turn.sent : 0;
  }

  async run(delayMs) {
    while (this.left() > 0) {
      await this.next();
      if (delayMs > 0 && this.left() > 0) await sleep(delayMs);
    }
  }
}

const runtimes = {};
for (const [key, agent] of Object.entries(AGENTS)) {
  runtimes[key] = new ScriptedRuntime(agent);
  await runtimes[key].connect();
}

const body = (req) =>
  new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => resolve(raw ? JSON.parse(raw) : {}));
  });

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, CONTROL);
    const input = req.method === "POST" ? await body(req) : {};
    const rt = runtimes[input.agent ?? url.searchParams.get("agent") ?? "A"];
    let out = { ok: true };
    try {
      if (!rt) throw new Error("no such agent");
      if (url.pathname === "/turn") {
        out = rt.turn
          ? {
              script: rt.turn.script,
              sent: rt.turn.sent,
              left: rt.left(),
              frames: rt.turn.frames.map((f) => f.kind + (f.state ? `:${f.state}` : "")),
            }
          : { script: null, sent: 0, left: 0, frames: [] };
      } else if (url.pathname === "/next") {
        const frame = await rt.next();
        out = { frame: frame ? { ...frame, args: undefined } : null, left: rt.left() };
      } else if (url.pathname === "/run") {
        // Not awaited: the caller watches the page while the turn plays.
        void rt.run(Number(input.delayMs ?? 0));
      } else if (url.pathname === "/finish") {
        await rt.run(0);
      } else if (url.pathname === "/drop") {
        rt.turn = null;
      } else if (url.pathname === "/last-tool") {
        out = { result: rt.lastTool ?? null };
      } else if (url.pathname === "/received") {
        out = { received: rt.received };
      } else if (url.pathname === "/forget") {
        rt.received = [];
      } else if (url.pathname === "/offline") {
        // The runtime leaves the hub: a question to it fails at once.
        rt.socket.disconnect();
      } else if (url.pathname === "/online") {
        if (!rt.socket.connected) {
          rt.socket.connect();
          await new Promise((resolve) => rt.socket.once("connect", resolve));
        }
      } else {
        throw new Error("no such route");
      }
      res.writeHead(200, { "Content-Type": "application/json" });
    } catch (err) {
      out = { ok: false, error: err.message };
      res.writeHead(400, { "Content-Type": "application/json" });
    }
    res.end(JSON.stringify(out));
  })
  .listen(Number(new URL(CONTROL).port), "127.0.0.1", () =>
    console.log(
      `scripted runtimes up: ${Object.values(AGENTS)
        .map((a) => a.name)
        .join(", ")}`,
    ),
  );
