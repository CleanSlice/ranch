// CLEAN-285: the accounts and agents the browser checks use.
//
//   node specs/041-agent-turn-indicators/e2e/seed.mjs
//
// The seed of specs/035-tool-reconnect-chat-queue/evidence, run on its own so
// the agent runtimes can be started after it. Idempotent. `lib.mjs` of 035
// refuses anything but a local API and a database with "e2e" in its name.
import { ACCOUNTS, AGENTS, api, prisma, seed } from "./lib.mjs";

const { ownerToken } = await seed();

// Front Desk can ask Back Office (RANCH-3): the connection the map draws as
// a line and `a2a.mjs` sends a question along. Made through the console's
// own route, so the pair credential and the card are the real ones.
const link = await api("POST", `/agents/${AGENTS.A.id}/peers`, {
  token: ownerToken,
  body: { peerAgentId: AGENTS.B.id },
});
if (![200, 201, 409].includes(link.status)) {
  throw new Error(`link Front Desk -> Back Office: ${link.status}`);
}
// Open to people who talk to Front Desk without reaching Back Office: for
// them it is "Colleague 1", an agent they are served by and never shown.
const peers = await api("GET", `/agents/${AGENTS.A.id}/peers`, { token: ownerToken });
const peer = (peers.data ?? []).find((row) => row.peerAgentId === AGENTS.B.id);
if (!peer) throw new Error("the link Front Desk -> Back Office is not listed");
const opened = await api("PUT", `/agents/${AGENTS.A.id}/peers/${peer.id}/visitors`, {
  token: ownerToken,
  body: { open: true, confirm: true },
});
if (opened.status !== 200) throw new Error(`open to visitors: ${opened.status}`);
console.log(
  `seeded: ${Object.values(ACCOUNTS)
    .map((a) => a.email)
    .join(", ")}; agents ${Object.values(AGENTS)
    .map((a) => a.name)
    .join(", ")}`,
);
await prisma().$disconnect();
process.exit(0);
