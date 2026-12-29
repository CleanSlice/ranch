# Share links

Every agent page has a **Share** action that mints one public link for that
agent: `<console origin>/share?token=sl_…`. Opening it gives a full-view chat
with that agent and nothing else — no login, no navigation, no console pages.

- **Share** is idempotent: an agent that already has an active link hands the
  same one back, so pressing it twice never breaks a link in circulation.
- **Regenerate** mints a new token and kills the old one in the same write —
  the link stays on, the old URL stops working. **Revoke** turns the link off
  entirely. Nothing else ends a token's life: links never expire on their own,
  and an open visitor page notices it was cut off within 30 seconds.
- Visitor requests carry `X-Share-Token` (the secret) and `X-Share-Visitor` (a
  secret this browser made for itself; the API keeps only its hash, so a visitor
  id seen elsewhere opens nobody's conversation) instead of a bearer token, and the console explicitly
  drops its own `Authorization` header on them so an owner previewing their
  link is treated as a visitor. The API re-validates the pair against the agent
  in the path on **every** request.
- The agent does not ask a visitor for an access code, whatever its access
  strategy: the hub marks each message whose link it has just checked, and the
  runtime lets it in as a guest's. This needs the agent on runtime 0.46.0 or
  later, restarted; an older one still asks.
- A visitor whom only the link let in may be anybody, so the agent answers them
  with less: of the built-in tools it has web search, forms and its skills, and
  it does not read `USER.md`, `MEMORY.md`, `HEARTBEAT.md`, its daily notes or
  the names of its stored keys. Nothing from such a conversation goes into the
  memory the others share. What visitors should know belongs in the agent's
  instructions or in a knowledge base. The tool servers connected to the agent
  do work for visitors: do not share an agent whose tools you would not hand to
  a stranger. All this holds while the agent's access is `approval`,
  `allowlist` or `code`. If you made an agent `public` only so that its share
  link works, set it back to `approval`: the link works without it.
- Each visitor gets their own conversation, stored on a channel the API names
  (`share-` and a random suffix, unrelated to the visitor's secret), so share
  traffic shows up in the agent's chat history for console users and is
  recognisable by that prefix. The name opens nothing: a value that is, or
  was, the name of a conversation is refused as a visitor's secret. A
  conversation from before visitors had a secret keeps its old name; the
  browser that kept the old id exchanges it once for a secret, within 30 days
  of the update and only if the conversation had a message in the last 30
  days. A tab left open across the update keeps working for 24 hours and is
  then asked to reload. Attachments are own-only: a
  visitor can read back the files they uploaded to their own chat, nothing else.
- A token grants exactly that one chat — only the agent name and status, no other agents,
  no console routes.

The `AgentShareLink` table ships in the hand-written migration
`api/prisma/migrations/20260907120000_agent_share_link` (additive: a new table
plus a cascading FK, safe on an existing database).
