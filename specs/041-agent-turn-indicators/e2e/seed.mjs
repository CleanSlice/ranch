// CLEAN-285: the accounts and agents the browser checks use.
//
//   node specs/041-agent-turn-indicators/e2e/seed.mjs
//
// The seed of specs/035-tool-reconnect-chat-queue/evidence, run on its own so
// the agent runtimes can be started after it. Idempotent. `lib.mjs` of 035
// refuses anything but a local API and a database with "e2e" in its name.
import { ACCOUNTS, AGENTS, prisma, seed } from "./lib.mjs";

await seed();
console.log(
  `seeded: ${Object.values(ACCOUNTS)
    .map((a) => a.email)
    .join(", ")}; agents ${Object.values(AGENTS)
    .map((a) => a.name)
    .join(", ")}`,
);
await prisma().$disconnect();
process.exit(0);
