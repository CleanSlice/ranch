# Agent tools: a module is not done until the agent can do it

Applies to `api/` (where tools live) and to anyone adding a capability to the
admin console.

## The one rule that explains the rest

**The console is a window; the chat is the hands.** Ranch was designed so an
operator can say "create a researcher agent on the Claude credential with the
docs knowledge base, connect it to «billing» and restart it" and have it
happen. Every screen in the admin console is a convenience over something the
agent can also do through a tool.

The defect this rule exists for (CLEAN-109): feature by feature, the console
gained screens whose actions had no tool. "Register the GitHub MCP server" got
"I can't do that from here" — not because the platform couldn't, but because
nobody handed the agent the tool. So, alongside tests:

> **A module that adds or changes a console capability ships the matching
> agent tool, with a topic, a title, a starter template, the right audience
> gating, and a spec — in the same PR.**

The API enforces the shape: it refuses to boot a tool without `topic`,
`title` and `template`, a tool without an audience, or a destructive tool
without a `confirm` parameter. The reviewer enforces the rest: the checklist
at the end of this document.

## Definition of done for a capability

| The console can… | …so the API must have |
|---|---|
| list / show | a read tool (`list_x`, `get_x`) returning what the screen shows, minus secrets |
| create / edit | a write tool taking the same fields as the DTO, calling the same service |
| delete / revoke / replace all / change a role / restart everything | a **destructive** tool with `confirm: true` that names what it is about to do |
| upload a file from the person's machine | nothing — say in a nearby tool's description that this stays in the console |
| show something only after a restart | the tool's result says so ("restart required") |

Plus: a spec beside the tool, and the tool visible in the chat's Tools panel
(open the Rancher chat, press the wrench; if your topic is not there, the API
did not boot your tool).

## Where a tool lives

```
api/src/slices/<slice>/<name>.tool.ts        # the provider class with @Tool methods
api/src/slices/<slice>/<name>.tool.spec.ts   # its spec
api/src/slices/<slice>/<slice>.module.ts     # providers: [..., <Name>Tool]
```

The tool class injects the **same** gateways/services the slice's controller
injects and calls them the way the controller does. A tool never re-implements
a rule the controller has; if the controller validates, the tool validates
through the same service. Reference module: `api/src/slices/agent/peer/`
(`peerAdmin.tool.ts` for operator tools, `peerSelf.tool.ts` for agent
self-service, `askAgent.tool.ts` for a tool that describes itself per caller).

Shared helpers: `api/src/slices/mcp/tooling.ts` — `ok`, `err`,
`requireOperator`, `requireOwner`, `requirePerson`, `requireAgent`,
`callerIsOperator`, `callerIsOwner`, `callerPerson`, `callerAgentId`,
`audienceAllows`, `confirmed`, `stripSecrets`, `CONFIRM_SENTENCE`,
`agentNotFound`, `ownerOnlyRefusal`, `ownerOnlyConversationsLeftOut`,
`ownerOnlyLeftOut`, `ownerOnlyLeftOutField`, `accessScope`,
`ACCESS_SCOPE_NOTE`, `OWNER_MANAGED_NOTE`. For
specs, `api/src/slices/mcp/testing.ts` has `asTrustedAgent`, `asPerson`,
`asGuest`.

## The `@Tool` metadata

```ts
@Tool({
  name: 'register_mcp_server',          // snake_case verb_noun; never renamed once shipped
  topic: ToolTopics.McpServers,         // an accordion of the Tools panel
  title: 'Register an MCP server',      // ≤ 60 chars, sentence case, no period
  template: 'Register the MCP server at «url» named «name»',  // ≤ 200 chars, «…» placeholders
  effect: 'write',                      // 'read' or 'write'; required
  destructive: false,                   // true ⇒ confirm parameter required
  description: '…what it does, what it returns, what to do next…',
  parameters: z.object({ … }),
})
```

- **Topics** are in `api/src/slices/mcp/decorators/topics.ts`. Add one there
  before using it; keep them mirroring console sections.
- **Templates are starters, not forms.** They exist so a newcomer can come up
  with an example message for that tool; the person edits freely. Write them
  as one imperative English sentence; placeholders are `«noun»`, never an id
  the person would not know (say `«agent name»`; the model resolves names via
  `list_*`).
- **`effect`** says what the tool does to the platform (CLEAN-240): `read`
  when calling it changes nothing anyone else could notice, `write`
  otherwise. A tool that stores something, starts a job, sends something or
  mints a link is a `write`, however small. The assistant's access levels are
  a rule over this mark — "Basic" is the tools filed as `read` plus the
  person's own — so a write filed as a read reaches people who were given
  "see and ask". A destructive tool is always a `write`; the API refuses to
  boot otherwise, and `tool-metadata.spec.ts` asks why a `read` tool is named
  `create_…`, `set_…`, `delete_…` and the like.
- **`parameters` is all a tool is handed** (RANCH-79). Before a tool's method
  runs, the dispatcher parses the arguments of the call with this schema
  (`api/src/slices/mcp/tool-arguments.ts`). A key the schema does not declare
  is dropped, at the top and inside every declared object. A declared
  argument of the wrong type, or outside a length, a range or a format the
  schema states, refuses the call before the tool runs, in a sentence that
  names the argument and what was expected and never repeats what was sent.
  A default fills in. A `null` for an argument that is optional and not
  `.nullable()` is read as not sent, at the top and inside every declared
  object, because some models send null for "nothing": the tool sees the
  argument absent, never as null. So declare `.nullable()` where null means
  something ("clear this field"), and only there; a null for a required
  argument refuses. So a tool reads only what it declares, and an `args`
  it passes whole to a service holds nothing else. Declare a plain
  `z.object`: no `.passthrough()`, no `.strict()`, no catch-all. An argument
  that has to be open-ended (a map whose keys the caller chooses, free-form
  JSON) is declared as a `z.record` or `z.unknown()`, keeps every entry, and
  is listed with its reason in `api/src/slices/mcp/tool-arguments.spec.ts`,
  which walks every tool; what travels inside it is the tool's to check.
- **Descriptions** are read by the model. Say what the tool returns and what
  to call next on the usual failure ("call list_agents to find the id").
- **A refusal names only a tool the caller has.** The next move in a result
  must be one this caller can make. An agent that was not found is answered
  with `agentNotFound(httpRequest, id)` from `#/mcp/tooling`, never with a
  sentence of the tool's own: it names `list_agents` for an operator and for
  any signed-in person (a `reader` tool since CLEAN-231, so every person has
  it), and for a caller that is nobody says only that there is no such agent
  for this caller. The same helper holds the one refusal that is not "not
  found": the Ranch assistant, for a person who has it and is not the Owner
  (CLEAN-263, see "Managing one agent"). A tool that answers with
  `agentNotFound` has it without doing anything; a tool with a "not found"
  of its own asks `ownerOnlyRefusal(httpRequest, id)` first. A tool that
  reads the assistant's conversations says so with a third argument,
  `'conversations'`, and the sentence fits what was asked (CLEAN-267, see
  "Reading the assistant's conversations").
- **A list that left something out says so.** A result that is silent about
  rows the caller may not read is read as "there are none". When what was
  left out is something the caller knows exists, the result carries a field
  that says it was left out and whose it is (`notIncluded`), and the
  description tells the model what the field means. When what was left out
  is what the caller's access lists hide, the result says that it covers
  this person's agents only (`scope`, CLEAN-268) and names nothing: see
  "A narrowed result says so".

## Audiences

An audience is decided by the party a call is made for, not by the agent's
token (CLEAN-232).

The Ranch admin agent calls these tools with its own token, and that token
carries Owner. Until CLEAN-232 "operator" meant "the token carries Owner", so
the agent did Owner things for whoever was chatting with it: a User could ask
it to delete any agent, and it did. The token still says what the agent may
do at most. What a call may do is the lesser of that and what the party
behind the call may do.

### The party

Every `tools/list` and `tools/call` is made for one of four parties:

| party | who | power |
|---|---|---|
| `person` | a signed-in console account, proven | the role that account has in the database now |
| `trusted` | the agent acting for itself: a scheduled job, a heartbeat, an administrator its own configuration names | whatever the agent's token carries |
| `peer` | another agent's question, proven (CLEAN-236) | none: a guest's. It carries the chain the question travelled and the person it was started for |
| `guest` | everyone else, and every call that names nobody | none |

A person is proven by an acting token. The hub signs one with every message
a signed-in console person sends (`acting` on the message, next to `user`);
it names the person, the one agent the message goes to and the person's
console session, lasts 60 minutes and carries no role. The runtime carries it
verbatim to each Ranch tool call of that turn, in
`_meta["ranch/actor"] = { kind: "person", token }`, and the API turns it back
into the person: signature, agent, session still alive, account still active,
role read from the database (`ActingPartyService`).

The agent cannot make an acting token, and one minted for another agent is
refused. As a bearer the token opens nothing: `JwtAuthGuard` and every other
verifier refuse it.

A colleague's question is proven by a hand-over token (CLEAN-236). When one
agent passes a question to another agent of this Ranch, the API signs a token
that names the receiving agent, the connection the question travels through,
every agent it has passed and the person the chain was started for, and
delivers it with the message (`handover` on the message). The receiving
runtime carries it on that turn's tool calls as
`_meta["ranch/actor"] = { kind: "peer", token }`, and the API turns it back
into the party (`HandoverService`). Power never travels with a hand-over: a
peer party is admitted to `everyone` and `agent` tools only and is refused by
`requirePerson`, so a question cannot tell the agent it reaches to rewire
itself. What the token is for is the next hop: `ask_agent` checks every
connection against the person the chain was started for, and refuses an agent
that is already in the chain. An invalid or expired token is a guest.

**No actor means guest.** A runtime that sends no `_meta["ranch/actor"]`, an
actor it cannot prove, a share visitor, a messenger user, an anonymous
widget: all guests. A guest gets `everyone` and `agent` tools and no
management tool, whatever the agent's token carries. That is the direction
this fails in on purpose: an agent on an old runtime image loses its
management tools until it is redeployed.

A person who calls the MCP endpoint with their own console token is that
person; the stated actor is ignored. The same holds for a person's own MCP
client, which presents a client key (RANCH-121, `docs/mcp.md`): the guard
turns the key into the person it belongs to, with the role the account has
at that request, and from there it is a person's call like any other.

### The audiences

One per tool, declared with `@ToolAudience`:

| audience | who may list and call it | in every method |
|---|---|---|
| `everyone` | any caller | nothing |
| `agent` | an agent runtime, for itself (the token names the agent, whoever it is answering) | `requireAgent(httpRequest)` |
| `person` | a signed-in person of any role | `const { userId } = requirePerson(httpRequest)` |
| `reader` | a signed-in person of any role, or whoever `admin` admits (so the Ranch admin agent on its own schedule keeps the tool) | `requirePersonOrOperator(httpRequest)`, then only what `AgentAccessService` says the caller reaches |
| `manage-agent` | whoever may manage at least one agent: an Owner or Admin, an agent with an Owner token acting for itself, a person who created an agent. And, tool by tool, a person for whom that tool was ticked in a custom pick of the assistant setting, when they talk through the assistant (CLEAN-254) | `const agent = await this.permission.manageable(manageCaller(httpRequest), id)` and `return agentNotFound(httpRequest, id)` when it is null |
| `admin` | an Owner or Admin; an agent with an Owner token acting for itself | `requireOperator(httpRequest)` |
| `owner` | the Owner; an agent with an Owner token acting for itself | `requireOwner(httpRequest)` |

```ts
@ToolAudience('admin')          // the class: every @Tool method in it
@Injectable()
export class UserTool implements IConditionallyListedTool {
  async isListedForRequest(req: Request) {
    return Promise.resolve(callerIsOperator(req));
  }

  @ToolAudience('owner')        // one method that is narrower than its class
  @Tool({ name: 'delete_user', … })
  async deleteUser(args, _context, httpRequest) {
    requireOwner(httpRequest);
    …
  }
}
```

**Which audience: the role of the console route the tool mirrors.** Read the
controller's `@Roles`. A route that is Owner-only is an `owner` tool. A route
that admits Owner and Admin, or states no role (which asks for Admin since
the role guard is global), is an `admin` tool. A route marked
`@ManagesAgent(...)` is a `manage-agent` tool: see "Managing one agent"
below. A tool
that acts on the caller's own things (their browser sessions, their
integration accounts) is a `person` tool and takes the person from
`requirePerson`, never from an argument: an id the model writes is not proof
of anything. Where an Owner or Admin may act for another user, keep the
argument and check it against the party.

Three locks, in this order:

1. The audience. The catalogue lists a tool only for a party its audience
   includes, and `tools/call` refuses any other with "not available to this
   caller", before the tool is resolved. This one has no fallback: a tool
   with no audience is listed for nobody, and does not boot.
2. `isListedForRequest`, where a class has more to say than its audience
   (`ask_agent` is listed only for an agent that has peers).
3. The `require*` call at the top of the method, for the day one of the
   first two is refactored.

The catalogue is therefore per party. The runtime lists with the same
`_meta` it calls with, so the model is never shown a tool that would refuse
it, and it needs no knowledge of Ranch's roles. The console's Tools panel
shows what an agent's token may hold, which is the catalogue for the
`trusted` party.

What each refusal says: a person who lacks the role, or an agent acting for
itself without it, gets `OPERATOR_REFUSAL`; a guest gets "This needs a
signed-in administrator."; a `person` tool with nobody behind the call gets
"This needs a signed-in person."

### Managing one agent

A tool that acts on ONE agent is a `manage-agent` tool, and it answers two
questions in two places.

Whether it is listed: for a caller who may manage at least one agent. An
Owner or Admin always; the Ranch admin agent acting for itself; a person
below Admin only when they created an agent, which the MCP handler asks the
agent slice once per call and notes on the call's request
(`callerManagesAgents`). A plain agent's token manages nothing, whoever it
names.

One more caller is listed single tools of this audience (CLEAN-254): a person
below Admin who talks **through the assistant** and for whom the tool was
**ticked in a custom pick** of the assistant setting, the account's own or
the role's. The Owner or an Admin ticks "Restart an agent" for a User; that
User created no agent and never will, so without this the switch did
nothing. Only a custom pick counts: a built-in level (Basic, Standard, Full),
the role's default or one somebody chose, opens no `manage-agent` tool this
way, so nothing widens for anybody by default. It is decided from the stored
level, in one place (`AssistantToolPolicyService.grantedToolsFor`), not by
comparing sets: a custom pick that happens to equal Standard is a custom
pick and counts. The handler asks the assistantAccess slice once per call
(`ASSISTANT_GRANT_RESOLVER`), keeps the names whose audience is
`manage-agent`, and notes them on the call's request; `audienceAllows` is
asked with the tool's name and answers for that tool alone
(`callerGrantedTool`). Holding `restart_agent` lists `restart_agent`, not
`delete_agent`. It is true for nobody else: not through another agent, not
with the person's own console token, not for a guest, not with the assistant
switched off for them, not on a built-in level.

Whether this call may touch the agent it names: one rule,
`AgentPermissionService.canManage`, the same one the console routes marked
`@ManagesAgent('id' | 'agentId')` go through.

```text
canManage(caller, agent) =
     caller is the Owner
  OR (agent is not the Ranch admin agent AND caller is an Admin AND caller reaches the agent)
  OR (agent is not the Ranch admin agent AND caller created the agent AND caller reaches the agent)
  OR (agent is not the Ranch admin agent AND the tool this call runs was
      ticked for the caller in a custom pick of the assistant setting
      AND caller reaches the agent)
```

A trusted party is allowed, a guest never. `reaches` is the access lists of
CLEAN-231 (`IAgentReach`, provided by `AgentAccessService`).

The fourth line exists for tools only. `manageCaller(httpRequest)` puts
`grantedThroughAssistant` on the party when the tool the handler is running
is one of the names it noted for this call, so the line is about that tool:
a User given `restart_agent` who gets `delete_agent` called for them by any
route is refused at the audience, and would be refused here too. A console
request builds its caller with `AgentPermissionService.callerOfBearer`,
which never sets it: a User manages nothing on the management routes by
having been given an ability in the chat. Which agents is not widened either:
they are the ones the person reaches, and never the Ranch admin agent.

So a class that holds only `manage-agent` tools answers its listing hook with
`callerHoldsManageTools(httpRequest)`: the caller manages an agent, or the
setting gave them at least one such tool. The audience has already decided
about the tool at hand by the time the hook runs.

**A grant is not an operator's power.** A person let in by the fourth line
may do to the agent what the tool is named for, and is still not an Owner or
Admin. Four things follow, and a `manage-agent` tool has to hold all four
(`managesByGrantOnly(httpRequest, agent)` says whether the caller is such a
person; `operatorOnly(httpRequest, agent, what)` is the refusal):

- It binds the agent to nothing that person has no route to read or decide:
  not a model credential, not a knowledge base, not a messenger bot, not an
  address outside the Ranch, not who may reach the agent. A parameter that
  names such a thing is refused by name, and the call saves nothing.
- Another agent it names is one the person reaches, and never the Ranch
  admin agent (`PeerService.connect`, `locate`, `setVisitors`).
- Its reply holds no more than a reader gets: `toGrantedView(agent)` in
  place of the row, and nothing from inside the pod.
- What other people said to the agent is not theirs to read: the
  conversation transcripts in its workspace (`sessions/`,
  `data/sessions/`, matched by `isTranscriptPath` however the path is
  spelled) are left out of what they are listed and refused by path
  (RANCH-79).

| Tool | For a person the setting let in |
|---|---|
| `update_agent` | `name` and `description` only; `llmCredentialId` and `knowledgeIds` are refused by name. Reply: reader view |
| `stop_agent`, `start_agent` | allowed. Reply: reader view |
| `get_agent_status` | `status` and the pod's `phase`, `ready`, `restartCount`, `containerWaitingReason`: what `GET agents/status` gives every account. No reason, deploy time, metrics or tool-server state |
| `get_agent_env`, `list_agent_mcps`, `get_agent_logs` | refused: the inside of the pod, and the names of servers only an operator can list |
| `get_agent_channels`, `check_agent_channels`, `set_agent_channels` | refused, the two reads included (RANCH-126): a bot token decides who talks to the agent from outside, and which bot that is, with its admin chat ids, is not theirs to read |
| `set_agent_visibility` | refused: public or private, and for which sites, is access |
| `import_external_agent`, `import_agent_from_card` | refused: an outside peer added by a manager serves everybody who talks to the agent. Their own is `import_my_peer_by_address` |
| `connect_agent_peer`, `refresh_agent_peer`, `remove_agent_peer`, `set_agent_peer_visitors` | allowed for a peer they reach; the Ranch admin agent at the other end is not found |
| `list_agent_files`, `export_agent_files` | the workspace without the transcript folders; the listing says so in `leftOut` |
| `read_agent_file`, `write_agent_file`, `create_agent_file` | a transcript path is refused, a write before a proposal is made (its card would show the present text); accepting a pending proposal that writes one is refused too |
| `delete_agent_file` | a transcript, and a folder that could hold one (`data`, the root), is refused before the confirmation is asked |
| `import_agent_files` | `includeSessions` is refused; without it an import skips the transcript folders by itself |
| `sync_agent_files` | allowed; a transcript at risk is counted (`transcriptsAtRisk`), not named |

The refused tools stay listed for a person whose setting holds them, and
answer with the refusal. An operator, and the person who created the agent,
are not refused by any of this: so the nine stay within a User's role
(`minRole` is still User, they are tickable and counted), and the editor
writes "Only on agents they created" beside each when the pick is for a
User (CLEAN-257). The nine are named once, in `CREATOR_OR_OPERATOR_TOOLS`
(`#/mcp/tooling`); the catalogue answers `ownAgentsOnly: true` for them. A
tool that starts refusing whole with `operatorOnly` is added to that list in
the same change, and `creatorOrOperatorTools.spec.ts` fails until it is.

**The agent's creator is not an operator either (RANCH-126).** A User who
created an agent calls the three channel tools, and gets less from them than
an Owner or Admin does. Who is let in to a bot is an operator's to decide, so
on these tools "operator" is asked of the party the call is made for
(`callerIsOperator`), never of the assistant's own token:

| Tool | For the agent's creator, a User | For an Owner or Admin |
|---|---|---|
| `get_agent_channels` | the bot, without `adminIds` | with `adminIds` |
| `check_agent_channels` | each connection's state, without `adminIds`, and who the agent answers (`answers`) | with `adminIds`, also when no bot is connected |
| `set_agent_channels` | connects, replaces and disconnects. `adminIds` in the call are left out and the stored ones kept, through a disconnect and the next connect too; the answer names them in `leftOut` and says in `whoIsLetIn` that an Owner or Admin decides who is let in; where the agent's runtime named `messenger_access`, that sentence says instead that a person who uses the agent in Ranch confirms their own chat by sending its code to the agent in its chat, and anybody else is let in by an Owner or Admin. `answers.rule` says who the bot answers; a save never changes it | sets, keeps (left out) or clears (`""`) `adminIds` |
| `set_agent_answer_rule` | not theirs: the tool is `admin`, so it is not listed and a call is refused. They read the rule with `check_agent_channels` | chooses `everyone` or `let_in`, after a `confirm` whose question names the agent's share link and its embed when it has them |
| `get_agent_env` | `TELEGRAM_BOT_ADMIN_IDS` is withheld | shown, as before |
| `get_agent_status` | `tools` lists every server with its state and `lastError: null`: the error text can hold a host or an address | with each server's last error, as before |
| the file tools on `data/access.json` | the file is not listed, and reading, writing, creating, deleting it or confirming a proposal that touches it is refused; `sync_agent_files` counts it at risk (`accessListAtRisk`) without naming it, and an attachment imported by name is not matched to it | as before, see below |

The three channel tools and the routes call the same services
(`ChannelConnectService`, `ChannelStateService`), so a rule of one is a rule
of the other. A new bot token is checked with Telegram before it is saved,
by `ChannelCheckService`, which also caps how often Ranch asks; a refusal
comes back as `error` with the route's `code` (`CHANNEL_TOKEN_SHAPE`,
`CHANNEL_TOKEN_REFUSED`, `CHANNEL_BOT_IN_USE`, `CHANNEL_CHECK_UNREACHABLE`,
`RATE_LIMITED`) and nothing is saved. The routes of the read, the save and
the state are open to the agent's creator as well, with the same reduction,
and after a save the running agent is told `channels_saved` where its
runtime named `messenger_access`. Why: `agentChannel/ADR.md`.

The state of an agent's tool servers is read by whoever manages the agent:
`GET /agents/:id/tool-state` is open to its creator, and `get_agent_status`
answers it as `tools`. Both go through one reducer, `detailAsRead` beside
`detailOf` in `agent/agent/domain/toolState.ts`: an Owner or Admin reads the
record whole, the creator the same servers without their last error. A
person the setting let in reads no tool-server state at all, as the table
above says.

Who an agent answers, everyone who writes or only people let in, is read by
whoever manages the agent and chosen by an Owner or Admin
(`set_agent_answer_rule`, `PUT /agents/:id/channels/answers`, both through
`AnswerRuleService`). The rule is the agent's, not the bot's: the visitors
of its embed are put to it too. The visitors of its share link are never
asked for a code (an agent on a runtime older than 0.46.0 still asks):
under `everyone` they are answered as everyone else is, under any other
rule as guests with fewer tools (`docs/guides/share-links.md`). A choice is
recorded and changes nothing until the agent starts again: the start that
finds it removes the old pod, waits until it is gone, and only then writes
the rule into `data/access.json`, because a running agent writes its own
copy over that file. A start that does not see the pod gone writes no rule
and leaves the choice waiting. Until then the read answers the rule in
force as `answers.rule` and the choice as `answers.chosen`. Why: the second
decision in `agentChannel/ADR.md`.

`data/access.json` is the runtime's store of who an agent lets in. It stays
an operator's file, in Files and through the file tools, with two limits
that hold for everybody: an import neither writes nor removes it, and saving
or deleting it is refused with `AGENT_RUNNING` unless the agent is stopped,
because a running agent writes its own copy over the file, and a failed one
may still have a pod alive. Stop the agent first, a failed one too: an edit
is read at the agent's next start.

The person is told the same (CLEAN-257). For a User the nine are never
"included", on a built-in level or ticked: the card
(`GET /me/assistant-access`) gives them the state `own_agents_only` and
leaves them out of the count, and `get_my_assistant_access` names them in
`neverOnOtherAgents`, apart from `onlyOnAgentsYouCreated`. The two lists
have two answers. What a level holds for a User's own agents can be opened
for other agents by a tick, and the assistant says so; the nine cannot,
and for those it says that an Owner or Admin does it. So the editor's
"N of M" for a User counts ticks, and the person's card counts what they
can ask for about any agent they are shown: the two differ by exactly the
abilities marked "only on agents you created".

**What a level means for a User.** The levels are a rule over area and
effect (see "What the assistant offers a person"), and by that rule Basic
holds the reading `manage-agent` tools and Standard the rest. For a User
that still means what it meant before CLEAN-254: the agents the User
created, of which there are none while only an Owner or Admin can create
one. So a User on Basic, Standard or Full who created nothing is listed no
`manage-agent` tool. `get_my_assistant_access` says so: it leaves those
abilities out of the area counts, of the person's own level and of the level
definitions alike, and names them under `onlyOnAgentsYouCreated`, next to
`agentsYouCreated`: the agents that person made and still reaches, an empty
list when there are none. Asked for such an ability on any other agent, the
assistant says that it works only on agents the person created, that this
one was not created by them, and that the Owner can allow it for other
agents by ticking it for their account; not "it is not included". With a
custom pick there is nothing to hold back and the fields are absent. The
console's editor still counts them in a User's level, which is the rule's
answer and not what that User can ask for.

**The Ranch admin agent is the Owner's alone.** Its workspace files are its
instructions, and its secrets, schedule and restart are Owner power for
whoever changes them: an Admin who could rewrite its `HEARTBEAT.md` would get
a scheduled turn that runs as a trusted party. Making an agent the Ranch
admin agent is an `owner` tool for the same reason (`set_agent_admin`, and
`isAdmin` on `create_agent`).

**Becoming the assistant is a yes to a list (RANCH-79).** An agent is built
from things an Admin may have written while it was an ordinary one, so the
Owner is shown them first. `get_agent_built_from` (`owner`, a read; the route
is `GET /agents/:id/built-from`) answers the template, skills, tool servers
(address, and whether a credential is stored), model credential, knowledge
bases, secret names, channels and the files a restart keeps, with a
`fingerprint`. `set_agent_admin` takes that fingerprint and `confirm`; a call
without the fingerprint, or with one that is not the build as it is now,
answers `ASSISTANT_BUILD_UNSEEN` or `ASSISTANT_BUILD_CHANGED` with the list as
it is now and changes nothing. `create_agent` with `isAdmin` works the same
way on what the new agent would be built from. The route and the tool call one
method (`AssistantPromotionService`): the flag, then the build is read once
more now that only the Owner can change it, then the previous assistant is
restarted as an ordinary agent and the new one through the full restart path.
A restart that does not start leaves the flag set and is said in `notice`;
restarting the agent is the repair. The fingerprint holds no secret, so a
credential or a secret replaced under the same name does not change it. In the
folders the runtime writes to (`data/`, `memory/`, `sessions/`, `workspace/`) it
covers the files somebody wrote through Ranch (the console, a tool, an import:
they carry Ranch's stamp) and lists them as `workspace.written`; what the pod
itself wrote there is counted and left out, or an agent at work would fail
every promotion. An agent created as the assistant is held to the ingredients
the Owner accepted, after it is created and again after the flag; on a
difference the flag goes back and the agent that call created is removed.

```ts
@ToolAudience('manage-agent')   // on the class when every tool names one agent,
@Tool({ name: 'stop_agent', … }) // on the method when the class also has fleet tools
async stopAgent(args, _context, httpRequest) {
  const agent = await this.permission.manageable(manageCaller(httpRequest), args.id);
  if (!agent) return agentNotFound(httpRequest, args.id); // unknown, or not this caller's
  …
}
```

`manageable` returns null both for an agent that does not exist and for one
the caller may not manage, and the tool gives its ordinary "not found" for
both, so a refusal never confirms that an agent exists. The routes do the
same with a 404. Resolve by name only among the agents the caller may manage
(`AgentLimitTool.resolveAgent`).

**One refusal says why: the assistant, to a person who has it (CLEAN-263).**
The Ranch admin agent is the assistant every person talks to. A person who
reaches it is shown it by `list_agents`, so "not found, call list_agents"
for its id hid nothing and read as a fault: a User asked the assistant to
restart itself, the tool said the agent it had just listed was not found,
and the assistant reported a discrepancy of unknown cause that was "not an
access limit". For that one agent and that one caller the answer is:

```json
{
  "error": "Rancher is the Ranch assistant. Only the Owner can restart, stop or change it.",
  "reason": "owner_only"
}
```

- Who gets it: a person who is not the Owner (an Admin as much as a User),
  who reaches the assistant: the assistant's own switch says so, through
  the access lists (`AgentPermissionService.ownerOnlyAgentFor`). The Owner
  and the agent acting for itself manage it and are never refused.
- Who does not: a person the assistant is switched off for, a guest, a
  colleague's question. For them it is an agent that does not exist, in the
  usual words. So is every other agent, whoever asks: an agent out of reach
  is still not found, and never named.
- Nothing follows the sentence. No next move, no other id, no "later":
  there is none for this person, and `reason` is there so the model does
  not guess one.
- It changes what a tool says, never what it allows. `canManage` and
  `manageable` are as they were, and the routes keep their 404: the
  consoles do not offer the action there, and say "This agent is managed
  by the Owner."

The seam is one place. The MCP handler asks the agent slice once per
`tools/call` (`AGENT_MANAGER_RESOLVER`, the way it asks who manages any
agent) and notes the answer on the call's request, together with whether
the tool being called is a `manage-agent` tool;
`agentNotFound(httpRequest, ref)` reads the note and answers the sentence
when `ref` is that agent's id or its name and the tool manages an agent. So
a `manage-agent` tool written as above needs nothing more, and a new one has
it from its first line. A tool of another audience keeps its not-found for
the same `ref`: an `admin` tool that reads an agent by id and was handed the
assistant's name where the id belongs is not refusing the assistant, and
"only the Owner can restart it" would answer a question nobody asked. The
connection tools refuse with a sentence of their own and call
`ownerOnlyRefusal` before it (`PeerAdminTool.guard`). No note, no resolver
or a resolver that throws all leave the answer at not-found: it fails
towards saying less. `assistantGrantReach.spec.ts` calls every
`manage-agent` tool through the real handler, as a User it was ticked for
and as an Admin, and holds each to the sentence for the assistant's id and
to not-found for an id that names nothing.

The other half is not inviting the attempt. `list_agents` and `get_agent`
mark the assistant's row `managedBy: "owner"` for everybody who may not
manage it, and the descriptions of those two and of `restart_agent`,
`stop_agent`, `start_agent`, `delete_agent` and `update_agent` say what the
mark means (`OWNER_MANAGED_NOTE`). It is a field of the tools: the routes'
`AgentDto` does not carry it.

#### Reading the assistant's conversations (CLEAN-267)

What people said to the Ranch assistant is the Owner's alone to read
(CLEAN-236): the chat tools take it out of the agents a caller may read
(`ChatTool.supervised`, the same rule as the `chats` routes). Taken out
used to mean "not found", and the same thing happened as with restarting
it. An Admin asked the assistant for its own conversations; `list_chats`
with the assistant's id said the agent was not found; the model searched by
the participant id instead, found the chat another agent had with that
person, and presented it as the assistant's. Then it said the assistant had
no conversations. So the same person gets the same kind of answer, with the
words for what they asked:

```json
{
  "error": "Rancher is the Ranch assistant. Only the Owner can read its conversations.",
  "reason": "owner_only"
}
```

- One sentence per kind of thing, never one per tool. `agentNotFound` and
  `ownerOnlyRefusal` take the kind as their last argument: `'manage'` (the
  default: restart, stop or change it), `'change'` (the same words, said
  by a tool of another audience that changes the assistant: its public
  link, an agent-wide tool server, who its bot answers), `'conversations'`,
  `'records'` or
  `'evaluations'` (CLEAN-268, "The assistant's records" below). A new kind
  is a new entry in `OWNER_ONLY_CAN` in `#/mcp/tooling`, and nothing else.
  `'built_from'` (CLEAN-271) is said about a thing the assistant is built
  from, by `builtFromRefusal`: "What the assistant is built from" below.
- Every chat tool answers it: `list_chats` and `sync_chats` for the
  assistant's agent id (`agentNotFound(httpRequest, id, 'conversations')`),
  `get_chat`, `get_chat_messages`, `summarize_chat` and `export_chat` for
  the id of one of its chats (`ChatTool.chatFor`, which asks
  `ownerOnlyRefusal` before its own "Chat … not found"). Nothing of the
  conversation is in the answer, and nothing is read before it.
- A chat id of the assistant's is confirmed to be one. That tells such a
  person nothing they may not know: they talk to the assistant, are shown
  it by `list_agents`, and are told by `list_chats` that its conversations
  are left out. Chat ids cannot be listed or guessed, and the answer holds
  no title, participant, count or date.
- A list that left it out says so. `list_chats` and `sync_chats` called
  without an agent id carry `notIncluded`: "The conversations of Rancher,
  the Ranch assistant, are not included: only the Owner can read them.
  That is an access limit, not an empty list."
  (`ownerOnlyConversationsLeftOut`). An empty page carries it too. With an
  agent id there is nothing left out and no field.
- Who gets either: the person the note is made for, as above. The Owner
  and the assistant acting for itself read everything and are told
  nothing. A person the assistant is switched off for is told nothing
  either: its id is not found, a chat of it is not found, and no list
  mentions it. An agent out of reach and an id that names nothing are not
  found, in the words they always had.
- A row names its agent. `list_chats`, `get_chat`, `summarize_chat`,
  `get_chat_messages` and `export_chat` carry `agentName` beside `agentId`,
  read once per call for the agents of the page. Every chat that reaches a
  result passed `supervised`, so a name is always one of an agent the
  caller reaches. The description of `list_chats` says that a search
  without an agent id matches across agents and where a row says whose it
  is.
- A count of conversations is a reading of them (CLEAN-270).
  `list_chat_topics` and `merge_chat_topics` name no agent and no chat:
  they read the installation's topics, the vocabulary the conversation
  summaries choose from (a summary coins none since 2026-11-28, and until a
  vocabulary exists, which is CLEAN-278, the list is empty). A topic is a
  subject somebody raised, so both ask `supervised` like the rest of the
  class: `conversations` counts only what the caller may read, a topic with
  none of those conversations is not listed and is "Topic … not found" to
  the merge, in the words used for a key that names nothing, and the list
  carries `notIncluded` when the assistant's conversations were left out.
  Whoever reads every conversation gets the whole vocabulary. The list is
  also a list across agents: when the caller's access lists narrowed what
  was counted it carries `scope` beside `notIncluded`, as `list_chats` does
  ("A narrowed result says so"). The merge names two topics and lists
  nothing, so it carries neither.
- It changes what the tools say, never what they allow. The routes are as
  they were: `GET /chats?agentId=` answers an empty page for the assistant
  and `GET /chats/:id` a 404.

A tool that starts hiding the assistant's records from an Admin gives its
kind a sentence here, as the next section does.
`api/src/slices/mcp/assistantConversations.spec.ts` calls every tool of
`ChatTool` through the real handler, by the assistant's agent id and by a
chat of it, and fails on a chat tool that takes neither.

#### The assistant's records (CLEAN-268)

Having the assistant means talking to it. What Ranch keeps ABOUT it is the
Owner's, by the same rule as its conversations: an Admin who reaches it is
not thereby the one who reads how much everybody used it, how the Owner
limited it, or what it was tested with.

| About the assistant | For a person who has it and is not the Owner | Why |
|---|---|---|
| Usage and cost: `agent_usage`; its rows and its share of the totals in `get_usage_overview`, `llm_usage` and `get_installation_stats` (with its limit refusals there) | `agent_usage` answers `reason: "owner_only"` ("Only the Owner can read its records."). The two sums leave it out of every row and every total and say so in `notIncluded` | What it spent is how much the whole installation leaned on it. It stays in the installation's totals for the Owner alone |
| Request limits and load: its line in `list_agent_limits` | Left out, with `notIncluded` | `get_agent_limits` is `manage-agent` and already refused it; the fleet view showed the same values |
| Paddock: every tool of `paddock/evaluation` and `paddock/scenario`, by its agent id, by the id of one of its evaluations or scenarios, and in the two lists | `reason: "owner_only"` ("Only the Owner can evaluate it or read its evaluations and scenarios."), nothing read, started, written or deleted. The lists leave its rows out and say so in `notIncluded` | An evaluation holds what was said to it in a test, what it answered and the tools it called; a scenario is what the Owner expects of it |
| Its connections, as pairs: `GET /agent-links` | A pair with it at either end is left out | `list_agent_peers` already refused it; the route listed the same pairs |
| Events and incidents | Open, as for any agent they reach | A row says that it was down, when, and who noticed: the status as reported (`reason`), the sender's name and the monitoring tool. No message, no tool argument, nothing the Owner configured; the same text goes to the team's channel |
| Its row in `list_agents` / `get_agent` / `list_skill_agents`, `get_rancher_status` | Open: the reader view, marked `managedBy: "owner"` | A person needs its id and whether it is up in order to use it |
| Files, secrets, env, MCP servers, logs, status and metrics, channels, peers and delegations, limits of one agent | Refused since CLEAN-263 (`manage-agent`) | |
| Conversations | Refused since CLEAN-267 | |

The seam is the reach, not a list of tools: `AgentReach.forRecords()`
(`user/agentAccess`) is the caller's reach with the assistant taken out,
whatever its switch says. Only a person the lists apply to has a switch, so
the Owner and the assistant acting for itself are untouched, and it costs no
query. A tool filters or checks with it and answers a single id with
`agentNotFound(httpRequest, id, 'records' | 'evaluations')`; a tool that was
handed the id of a record asks `ownerOnlyRefusal` before its own "not
found" (`PaddockEvaluationTool.reached`, `PaddockScenarioTool.reachedScenario`);
a list over every agent spreads `ownerOnlyLeftOutField(httpRequest, 'usage
figures')` into its result. Who is told and who is not is as for the
conversations: a person the assistant is switched off for gets not-found
and no field.

The routes agree and keep the console's way of refusing: a route that names
the agent carries `@AgentScoped(source, { records: true })` and answers the
404 of an agent that does not exist; a route that names a record answers
its own 404; a list is filtered. `agentRecordsRoutes.spec.ts` holds each of
them to it, `mcp/narrowedLists.spec.ts` the tools.

**The consoles say it too (CLEAN-269).** A 404 and a filtered list are the
API's way of refusing; left as they come, a page shows them as "nothing
here" or as a fault, which is what the tools were stopped from saying. So a
console page that touches one of these records, for a viewer who is not the
Owner, does two things. It does not ask for what it knows is not theirs: the
viewer's role and `isAdmin` on the agent are on the page already
(`ownerOnlyAssistant` in `admin/slices/agent/agent/utils/agentAccess.ts`,
`canShareAgent` in the app's twin). And where a list or a total is without
the assistant, it says so in one quiet line, in the tools' sentence
(`ownerOnlyLeftOutText`: "The usage figures of Rancher, the Ranch assistant,
are not included: only the Owner can read them."; the app's Statistics say
the same through `stats.installation.owner_only`). The management console's
Chats page with the assistant picked lists the viewer's own conversations
with it (`GET /me/chats`), since those are theirs. A record opened by an
address the API answers "not found" for is one "not available" state
(`PageNotAvailable`), the same for an id that names nothing and for a
record of the assistant, with nothing asked about it afterwards. A new page
over these records does the same;
`specs/032-agent-user-access/e2e/assistant-pages.mjs` walks them as an Admin
and fails on a request for a route closed for the assistant.

**What is done TO the assistant outside the manage rule.** A few tools
change something about an agent and are open for every agent the caller
reaches, because for an ordinary agent reaching it is all it takes. For the
assistant each is managing it:

| Tool / route | For a person who has the assistant and is not the Owner |
|---|---|
| `get_share_link`, `create_share_link`, `regenerate_share_link`, `revoke_share_link`; the four `agents/:agentId/share-link` routes | `reason: "owner_only"` in the words of `manage`; the routes answer 404 (`@AgentScoped('agentId', { ownerManaged: true })`). The link decides who reaches the assistant from outside, and reading it is holding it. A link the Owner made keeps working: the visitor's side (`POST /share/resolve`, the chat's share headers) asks the token and nobody's account |
| `start_mcp_oauth` without `subject` | the same refusal, also when no agent is named and the caller is the assistant: that connection is shared by everybody who talks to it. With `subject` it is one person's own account and stays theirs |

Such a tool asks `reach.forChanges()` (the same cut as `forRecords`, named
for what the caller does) and answers `agentNotFound(httpRequest, id,
'change')`. What a person does for themselves in relation to an agent is
not this: their pin, their own conversation, their own account on a tool
server. `narrowedLists.spec.ts` reads every writing tool that names an
agent, or asks the reach, without going through `manageable`, and fails
until each is filed as one or the other.

#### What the assistant is built from (CLEAN-271)

**Its template's scenarios too.** A paddock scenario is text that is sent to
an agent when an evaluation runs: its messages are the turns, its `setup`
writes files and environment variables into the directory and the process the
agent is started in (what it may write: CLEAN-281, below). The scenarios scoped to a template the assistant is built from run
whenever the Owner evaluates the assistant, so they are the Owner's: for
anybody else `create_paddock_scenario`, `update_paddock_scenario`,
`delete_paddock_scenario` and `generate_paddock_scenarios` answer
`reason: "owner_only"` (`builtFromScenariosRefusal`), the routes 403
`ASSISTANT_BUILT_FROM` on a write that names the template and 404 by id, and
the reads leave them out and say so, as the assistant's own scenarios are
read since CLEAN-268. An evaluation runs the scenarios of its own agent and
no others: a scenario named by id from another scope is not copied into the
run's snapshot, and a run started by anybody but the Owner leaves the
scenarios of the assistant's template out of an ordinary agent that sits on
it. A run keeps a copy of its scenarios, and everything else it holds is
about them (results, counts, a trace, a report, a log, the runner's error
text), so a run that holds one of those scenarios is not taken apart: for
anybody but the Owner it does not exist. Every read of it and every action
on it (get, scenario result, report, trace, logs, rerun, abort) answers as
for an evaluation that does not exist, and the lists leave it out; one
question, asked in `PaddockEvaluationService.getById`. Only an agent that
sits on a template the assistant is built from can have such a run, and
only the Owner can start one. The log of a run is kept per run, under the
evaluation's id, never per agent. The download of such a template has no
scenarios for anybody but the Owner. A template archive never makes a tool
server `builtIn`.

**Paddock runs on the API host (CLEAN-281).** An evaluation boots the agent
under test inside the paddock CLI, a child of the API, on the API's own
host: its files, its network, its user. Until CLEAN-281 that child was
handed the API's whole environment (database URL, JWT secret, hub key,
storage keys, every vendor key), its sender `eval-user` was a runtime admin
(added to `TELEGRAM_BOT_ADMIN_IDS`, with `RANCH_ADMIN=true`), and the turn
could call `process_exec` (paddock's default block list names `process`,
not it), `file`, and `http`, whose Bun `fetch` reads `file://`. A scenario
an Admin wrote could ask for the API's secrets and read them back in the
report; with the JWT secret they could sign the Owner's token. Three walls
now, in `paddock/evaluation/data/paddockSandbox.ts`, each enough alone for
what it covers:

- **The environment is built from a list** (`PADDOCK_ENV_KEYS`): the
  platform variables a process needs, the judges' credentials and the
  agent's own (`Agent.llmCredentialId`, as a deploy resolves it), the API's
  address, and `RANCH_API_TOKEN=eval-sandbox-token`, always, whatever the
  API's own environment holds. Never copied from `process.env` and pruned.
- **The sender is an ordinary sender.** No admin ids, no `RANCH_ADMIN`, for
  anybody, the Owner included: the runtime's admin tools are a shell and
  the filesystem of the API host, which no evaluation should hold. A
  scenario's `setup.env` cannot set a variable that decides standing,
  carries a credential or routes a call (`scenarioMaySetEnv`), and
  `setup.files` writes only relative paths inside the agent's directory
  (`scenarioMayWriteFile`); what was left out is said in the run's log.
  Scenarios that exercise an admin-only tool (`memory_save`, `secret_*`)
  no longer see it and score accordingly.
- **The runtime's tools are blocked but for a short list**
  (`PADDOCK_ALLOWED_TOOLS`: `message`, `web_search`, `skill_load`,
  `tool_describe`, `render_form`, `agent_status`, `session_list`). paddock
  takes only a block list, read from `<runtime>/.paddock/config.json`, so
  the runner reads the runtime's tool names from its source, blocks every
  one not allowed (a tool added to the runtime tomorrow included), writes
  the list there before every run, reads it back, and does not start a run
  whose list did not land or whose tools it could not read.

This is containment, not a sandbox. A run that needs the admin tools, a
browser or the network needs its own pod, started through the workflow
provider as a deployed agent is.

Managing the assistant is the Owner's. Its pod, though, is put together at
every restart from things that are not the agent, and an Admin could write
each of them: rewrite `SOUL.md` in its template, and the next restart copied
it into the assistant, whose next scheduled turn ran as a trusted party on
an Admin's instructions. The escalation CLEAN-232 closed on the agent was
open through its ingredients. So: **a resource the assistant is built from
is changed by the Owner only.**

What a restart assembles (`AgentDeployService.restartAgent`,
`ArgoWorkflowGateway.resolveManifestInput`), and who writes it:

| Ingredient | How it reaches the pod | Who writes it |
|---|---|---|
| The agent's row: name, config, resources, debug, `templateId`, `llmCredentialId`, `knowledgeIds`, `isAdmin` | read at deploy | the Owner (`manage-agent`, `@ManagesAgent`; `set_agent_admin` is `owner`). No tool or route moves an agent to another template |
| Its workspace files, secrets, channels | S3 under `agents/<id>/`, the secret store | the Owner (CLEAN-232) |
| Its template: `image`, tool allowlist, default knowledge bases | `template.image` is the pod's image | the Owner (this section) |
| The template's files | copied over the workspace at every restart (`resyncFromTemplate`) | the Owner |
| The skills the template attaches | written to `.agent/skills/<name>/` (`syncSkillsFromTemplate`) | the Owner, the skill and the attaching both |
| The tool servers the template attaches, and the built-ins every agent is handed (CleanSlice and Ranch: `INJECTED_MCP_IDS`; the ids Knowledge and Documents had stay reserved, RANCH-120) | `MCP_SERVERS_B64` (`AgentMcpResolver`). The Ranch server is sent the assistant's token, which carries Owner | the Owner: address, credential, enabled |
| Its model credential | `LLM_*` | the Owner |
| Its knowledge bases and their documents | what `query_knowledge` retrieves into its turns | the Owner |
| `rancher.seeded_hash` | a changed hash makes the next API start wipe and reseed the Rancher template | the Owner (the `rancher` setting group) |
| `agent_defaults.image` | the image `RancherService.ensureTemplate` gives the Rancher template when the Owner generates it; read nowhere else | the Owner (that one key) |
| `agent_defaults.hidden_tools` | the tools no agent is offered: taken out of every agent's catalogue, the assistant's included (`HiddenToolsService`, RANCH-120). Empty unless a built-in server had been switched off when Knowledge and Documents became part of Ranch | the Owner (that one key) |
| The settings that name where stored secrets and files are sent (RANCH-79): in `integrations.*` the hub and API addresses, the S3 endpoints, bucket, region and key pair, the secret provider and its prefix; in `infrastructure.*` where the manifest is posted, the API's public address, the agents' namespace, the knowledge service's address and the certificate switch; in `knowledge.*` the store's address and bucket | env of every pod, and the API's own work for every agent | the Owner, for every agent: see "Settings only the Owner writes" below |
| The other settings every pod is built with: the rest of `integrations.*` (the hub key, the GitHub account and token), of `infrastructure.*` (the workflow provider, the installation's label) and of `knowledge.*` (its key, switches and model choices), and `a2a.*` | env of every pod, and the API's own work for the agent | an Admin writes them, for every agent but the assistant: see "The settings it is deployed from" below |

Which resources those are is read off the rows at the moment of the call
(`AssistantBuildService.ingredients`, `agent/assistantBuild`): the
assistant's row, its template, what that template attaches. Rebind the
assistant to another credential and the old one is an ordinary credential
again. Two things are named by the code and not by a row: the Rancher
template (`template-rancher`), which the setup makes the assistant from and
which is the Owner's before the assistant exists, and the injected
built-in servers.

**Tools.** The MCP handler asks once per call, for an operator who is not
the Owner (`ASSISTANT_BUILD_RESOLVER`, the way it asks
`AGENT_MANAGER_RESOLVER`), and notes the ids on the call's request. A tool
asks `builtFromRefusal(httpRequest, kind, id, name)` before it writes, and
before `confirm`:

```json
{
  "error": "The skill «deploy» is part of what Rancher, the Ranch assistant, is built from. Only the Owner can change it.",
  "reason": "owner_only"
}
```

The kind is `built_from` in `OWNER_ONLY_CAN`. The assistant is named to a
person who has it and is "the Ranch assistant" to one who does not: unlike
the refusals above this one is said to every non-Owner, because an Admin
without the assistant could rewrite its template just as well. A lookup that
throws refuses every guarded write of that call (`BUILT_FROM_UNKNOWN`): an
error must not open what the rule closes. The Owner and the assistant acting
for itself are noted nothing and refused nothing.

| Tool | Refused on |
|---|---|
| `update_template`, `set_template_skills`, `set_template_mcps`, `set_template_tools`, `write_template_file`, `delete_template` | the assistant's template |
| `install_template_from_git` | a manifest whose `metadata.id` is the assistant's template, or that would register a server under an injected id. The service asks back before it writes (`InstallGuard`) |
| `update_skill`, `delete_skill`; `import_skill`, `import_skill_from_url` with `overwrite` | a skill its template attaches. The import finds its target by slug, never by id |
| `update_mcp_server`, `delete_mcp_server` | a server its template attaches, and each injected built-in |
| `update_llm`, `delete_llm` | its credential |
| `update_knowledge`, `set_knowledge_reader_access`, `index_knowledge`, `delete_knowledge`, and the five source tools | its knowledge bases, the template's defaults included |
| `upsert_setting`, `delete_setting` | the `rancher` group, `agent_defaults.image` and `agent_defaults.hidden_tools`. The same two tools refuse `auth.registration_enabled` and the destination settings, which are the Owner's whatever the assistant is built from: see "Settings only the Owner writes" below |

**Binding is a write.** A new skill, server, credential or base is an
Admin's to create: it has a new id and is attached to nothing. Making it the
assistant's is a write to the assistant's template or row, which is
refused. Skills, servers, credentials and bases are bound by id; a skill's
name is unique and is only the folder it is written to; no create tool or
DTO takes an id. `restart_template_agents` and `redeploy_skill_agents`
leave the assistant running (`skipped`), so nothing but the Owner's restart
brings a change into it.

**Routes** keep their role and answer **403** with
`code: "ASSISTANT_BUILT_FROM"`, not a 404: an Admin reads these resources.
A route that names its resource in the path carries
`@ChangesAssistantIngredient(kind, param)` (`AssistantBuildGuard`, global);
one that names it elsewhere calls `AssistantBuildService.assertMayChange`.
`POST /rancher/template` is `@Roles(Owner)`. Lists and details carry
`assistantDependency`, and the management console shows such a resource
read-only with one line ("Part of what Rancher, the Ranch assistant, is
built from: only the Owner can change it.", `useBuiltFrom`).

**Its secrets are nobody's to read, the Owner's included.** CLEAN-271
withheld the key of the credential the assistant runs on and the credential
of a server it is handed from everybody but the Owner, and sent every other
credential to any Admin, because the edit forms were filled from them. Since
CLEAN-275 a stored secret is write-only for everybody (see "Secrets" below):
`AssistantBuildService.mark` only says `assistantDependency`, and the rows
reach it already without their secret. The runtime reading its own
`GET /agents/:id/mcps` with its own token still gets the credentials it
connects with. The assistant's service token is minted at deploy and written
into the pod's env only: no route or tool returns it, the env preview is
built with an empty token, and the Ranch server's row holds the placeholder
`${RANCH_API_TOKEN}`, not a token.

**The platform upgrade is not an ingredient.** `POST /upgrade` and
`run_upgrade` (Owner, Admin) pull `origin/main` into a local checkout and
are refused in deployed mode. They change when a release lands, not what is
in it: nothing a caller passes reaches the assistant.

**Shared resources.** The rule follows the resource, not the agent: one
credential for every agent, the assistant included, is the Owner's to edit
or delete; so is a template or a skill the assistant shares with ordinary
agents, and the built-in servers for the whole Ranch.

**Template texts are not an ingredient (RANCH-117).** `create_template` and
`update_template` write what people read when they choose a template for a
new agent: `description`, `useCase`, `longDescription`, `needs` and
`exampleQuestions`. The template's creator or the Owner may change them; on a
template the assistant is built from `update_template` is the Owner's, as in
the table above. `useCase: null`, `""` and `[]` clear a text, and an
argument that is left out changes nothing. A change shows at once: it needs no
approval, no new version and no restart, and the build's fingerprint does not
cover it. `create_agent` still accepts the assistant's own template
(`assistantOwn` in `list_templates`), because the Owner makes the assistant
again with it.

**The settings it is deployed from.** An Admin runs the installation from
the Settings pages and keeps doing so. Several of those settings decide what
the assistant loads and where its token goes, so the assistant is deployed
from the values **the Owner approved**, not from the live ones
(`AssistantSettingService`, `setting/domain/settingScope.ts`):

- The groups are `integrations`, `infrastructure`, `knowledge`,
  `agent_defaults` and `a2a` (`APPROVED_SETTING_GROUPS`): every group read
  while a pod is deployed or while the API works for an agent. Whole groups,
  so a key added to one is covered the day it is added.
- There is no copy of the settings. A person's write goes through
  `ISettingGateway.writeBy`; when it is not the Owner's and the group is one
  of those, the value the setting HAD is kept in `AssistantSettingPin`, in
  the same transaction and the same stored form. No row means approved =
  live, which is every installation at the migration and every setting only
  the Owner touched. The Owner's write removes the row; so does a value that
  comes back to the approved one. Nothing is initialised when an assistant
  is created or promoted.
- Settings have one reader, `ISettingGateway`, and every read is made in one
  of three states carried by `AsyncLocalStorage`: **approved** for work done
  for the assistant (`servingAssistant(true, …)`: its deploy, restart, stop,
  env preview, and every HTTP request that carries its token or names its
  id in a route parameter, the query or the body), **live** for work that
  said it is for another agent or for none (an ordinary agent's deploy,
  every other HTTP request), and **undeclared** for work that said nothing
  (the hub's socket handlers, scheduled jobs), which reads approved. Code
  that forgot to say whom it works for fails towards the Owner.
- The state is a marker, never a copy of the approved values, and a request
  for the assistant is approved whether or not anything is kept back when
  it arrives. A deploy is long, and an Admin may change a setting in the
  middle of it: each read that is not live takes the setting rows and the
  kept values in one REPEATABLE READ transaction, which is one snapshot of
  the database, and a write moves both in one transaction, so a read sees
  both or neither. Nothing is remembered from one read to the next.
- A person READING settings reads live, always: the Settings routes,
  `list_settings` and `get_setting` run in `readingSettingsAsShown`
  (CLEAN-275). A request that carries the assistant's token is entered
  approved by the interceptor, so a person asking the assistant to list the
  settings was shown the value kept back for it, not the one the
  installation runs on. The approved scope is for work done FOR the
  assistant (its deploy, its env preview, its own knowledge queries), not
  for showing settings to somebody through it.
- The Owner sees what is kept back: `GET /rancher/settings`,
  `get_assistant_settings`, `settingsDrift` on the Owner's
  `GET /rancher/status` and `get_rancher_status`, and a notice on the
  Rancher page. A key, what happened (changed, added, removed), who and
  when; never a value. `POST /rancher/settings/apply` and
  `apply_settings_to_assistant` (`owner`, `confirm`) make the live values the
  approved ones for exactly the list the Owner was shown: each row carries a
  `version`, the tool an `applyToken`, and a list that changed since is
  refused whole (409 `SETTINGS_CHANGED`). An Admin is told under the form:
  "The Ranch assistant keeps the values the Owner approved; this change
  applies to other agents."

**Settings only the Owner writes (RANCH-79).** One table,
`setting/domain/ownerOnlySettings.ts`, asked by the Settings routes and by
`upsert_setting` / `delete_setting`, so a row there is the whole change on
every surface. Beside what the assistant is built from (the `rancher` group
and `agent_defaults.image`, above) it holds two more kinds, and these are
the Owner's for every agent, not only for the assistant:

| Kind | Keys | Why |
|---|---|---|
| Who may sign up (`REGISTRATION_OWNER_ONLY`) | `auth.registration_enabled` | an Admin limited to some agents could open the register page and sign up a second account, which starts with no lists |
| Where stored secrets and files are sent (`DESTINATION_OWNER_ONLY`) | `infrastructure.argo_url`, `api_public_url`, `agents_namespace`, `lightrag_url`, `kube_skip_tls_verify`; `knowledge.url`, `s3_bucket`; `integrations.bridle_url`, `ranch_api_url`, `s3_endpoint`, `s3_endpoint_agent`, `s3_bucket`, `aws_region`, `secret_provider`, `aws_secret_prefix`, `aws_access_key_id`, `aws_secret_access_key`; `security.internal_hosts` | a stored secret is write-only for everybody (CLEAN-275), but the API and the pods send it where these keys say: whoever chooses the destination reads the secret. The key pair names the account the stores belong to, a bucket names the store, and the internal host list names the hosts inside the network that the API may call with the credentials it holds (RANCH-79). `kube_skip_tls_verify` is retired: nothing reads it and the catalogue does not name it; it stays in the table so the row an installation may still hold is the Owner's alone to remove |

A route answers **403** with the kind's code and its sentence; a tool
answers the same sentence with `reason: "owner_only"` and writes nothing.
Reading is unchanged, and the catalogue in the descriptions of the settings
tools (`describeSettingCatalog`) marks these keys "Owner only", so the
attempt is not made. A value an Admin wrote
before the rule stays in force until the Owner changes it; for the
assistant it was already kept back and shows in the Owner's drift list. A
new key that names an address, a store or an account is added to the table
with its reason, in the change that adds the key.

What stays live, and what that means:

| Live | Effect on the assistant |
|---|---|
| The hub's check of a runtime's key reads the API's own `BRIDLE_API_KEY` env, not the setting | None from the setting. `integrations.bridle_api_key` is only what a pod is GIVEN; a changed value keeps other agents from connecting until they restart |
| `aws/s3/S3Repository` builds its client once per process from the settings it read first | Chat attachments and knowledge files use that client for every agent. It is not the assistant's workspace, template or secrets, which connect per call and are served approved. A changed bucket reaches it only after an API restart, and then in the state of whoever reads first |
| Work that declares nothing, while a setting is kept back | Reads the approved value: the hub's handlers and scheduled jobs follow an Admin's change to these groups only after the Owner applied it. Availability for other agents, never a redirect of the assistant |
| An Admin wrote every setting and, until CLEAN-275, read every value (`GET /settings`) | Closed by CLEAN-275: a secret setting, and a key the catalogue does not know, answer `set` and never the value, to anybody. `integrations.bridle_api_key` equals the API's `BRIDLE_API_KEY` (the hub checks a runtime against the env, a pod is given the setting); whoever read it before the release can connect to the hub as any runtime until it is rotated (`docs/operations/secret-rotation.md`) |
| The platform's own writes (`upsert` on the gateway: seeded defaults, a migration flag) | Not a person's, so nothing is kept back for them |

Template-scoped paddock scenarios are tests, not ingredients.

`mcp/assistantBuiltFrom.spec.ts` calls every write tool through the real
handler on each kind of ingredient, assembles the assistant's next pod with
the deploy's own code before and after, and compares the bytes;
`agent/assistantBuild/guards/assistantBuildRoutes.spec.ts` does the same
for the routes. Each reads its slices and fails on a write tool or a
non-GET route that is not filed as asking the rule or exempt with a reason.

The `manage-agent` tools:

| Tool file | Tools |
|---|---|
| `agent/agent/agentAdmin.tool.ts` | `stop_agent`, `start_agent`, `delete_agent`, `get_agent_status`, `get_agent_env`, `list_agent_mcps` (`get_cluster_capacity` stays `admin`; `pin_agent` is `person`) |
| `rancher/rancher.tool.ts` | `restart_agent`, `update_agent` (`create_agent` and the rest stay `admin`; `list_agents` and `get_agent` are `reader`; `set_agent_admin` is `owner`) |
| `agent/agentChannel/agentChannel.tool.ts` | `get_agent_channels`, `check_agent_channels`, `set_agent_channels` (`set_agent_answer_rule` is `admin`) |
| `agent/file/file.tool.ts` | `list_agent_files`, `read_agent_file`, `write_agent_file`, `create_agent_file`, `import_agent_files`, `delete_agent_file`, `sync_agent_files`, `export_agent_files` |
| `agent/secret/secret.tool.ts` | `list_agent_secrets`, `set_agent_secret`, `delete_agent_secret`, `replace_agent_secrets` |
| `agent/limit/agentLimit.tool.ts` | `get_agent_limits`, `set_agent_limits`, `set_agent_visibility` (`list_agent_limits` and `set_landing_agent` stay `admin`) |
| `log/log.tool.ts` | `get_agent_logs` |
| `agent/peer/peerAdmin.tool.ts` | `list_agent_peers`, `list_peer_candidates`, `preview_agent_card`, `list_agent_delegations`, `connect_agent_peer`, `import_external_agent`, `import_agent_from_card`, `refresh_agent_peer`, `remove_agent_peer` |

`create_agent` records who created the agent: the person the call is made
for (`callerPerson(httpRequest)?.userId`), nobody for a trusted party. It is
written once and no tool or route changes it.

### The audience of every tool class

| Tool file (under `api/src/slices/`) | Audience | The console route it mirrors |
|---|---|---|
| `agent/agent/agentAdmin.tool.ts` | `admin`; `manage-agent` for the six tools that name one agent; `person` for `pin_agent` (`PUT`/`DELETE agents/:id/pin`: User) | `agents`: Owner, Admin; `PUT`/`DELETE agents/:id`, restart, stop, start: `@ManagesAgent` |
| `agent/assistantBuild/assistantSetting.tool.ts` | `owner` | `GET /rancher/settings`, `POST /rancher/settings/apply`: Owner |
| `agent/agentChannel/agentChannel.tool.ts` | `manage-agent`: the agent's creator calls the tools, without admin chat ids (RANCH-126). `admin` for `set_agent_answer_rule`: who an agent answers is never its creator's to choose | `agents/:id/channels` (read and save), `agents/:id/channels/state`: Owner, Admin and User, `@ManagesAgent`, so among Users the agent's creator; `agents/:id/channels/answers`: Owner, Admin, `@ManagesAgent` |
| `agent/event/agentEvent.tool.ts` | `admin`; `owner` for `set_notification_destination`, `send_test_notification`, `remove_notification_destination` | `agent-events`, `agent-incidents`, reading the destination: Admin. Setting, testing, removing it: Owner |
| `agent/file/file.tool.ts` | `manage-agent` | `agents/:agentId/files`: Admin by default, `@ManagesAgent` |
| `agent/limit/agentLimit.tool.ts` | `admin`; `manage-agent` for `get_agent_limits`, `set_agent_limits`, `set_agent_visibility` | `agent-limits`, `agents/:agentId/limits`: Owner, Admin; the write is `@ManagesAgent` |
| `agent/peer/peerAdmin.tool.ts` | `manage-agent`, and a person: each tool answers for what the person the call is made for may see, so an agent acting for itself is refused. `set_agent_peer_visitors` takes somebody who manages both agents | `agents/:agentId/peers`: Owner, Admin; the writes are `@ManagesAgent`; `PUT …/peers/:peerId/visitors` |
| `agent/peer/peerSelf.tool.ts` | `person` (CLEAN-236; it was `agent`, so a visitor with no account could connect and remove an agent's colleagues) | none: the colleagues of the agent the person is talking to, among the agents that person reaches |
| `agent/peer/askAgent.tool.ts` | `agent` | none. The colleagues it offers and accepts are decided per call, for the party: see "Whose colleague" below |
| `agent/secret/secret.tool.ts` | `manage-agent` | `agents/:agentId/secrets`: Admin by default, `@ManagesAgent`. A name that is a person's connection (`mcpOauth:<server>:<person>`) is written by that person and the Owner only, on the routes and the tools alike (RANCH-79) |
| `agent/shareLink/shareLink.tool.ts` | `admin` | `agents/:agentId/share-link`: User. Narrower than the route until "who may manage this agent" exists. The Ranch assistant's link is the Owner's on both (CLEAN-268) |
| `agent/template/templateAdmin.tool.ts`, `agent/templateInstall/templateInstall.tool.ts` | `admin` | `templates`: no role stated |
| `bridle/attachment.tool.ts` | `everyone` | none: reads an attachment of the calling agent |
| `browser/browser.tool.ts` | `person` | `browser/sessions`: the caller's own sessions |
| `agent/agent/myAgent.tool.ts` | `person` | `me/agent-offer`, `me/agents`: User. Through the Ranch assistant or the person's own client only, never through another agent, which would act with an operator's role. What the person may create and creating one, within their quota and from the templates offered to them; there is no argument that names a person (RANCH-132) |
| `agent/toolCatalog/toolCatalog.tool.ts` | `admin` | `agents/:id/tools`: Owner, Admin. The Tools panel of an agent the caller reaches: names and titles, never the descriptions (RANCH-132) |
| `bridle/activity/activity.tool.ts` | `person` | `me/activity`: User. What each agent is doing in the person's own conversation; kept to the asking agent as the chat tools are. The open questions between agents stay with the console's feed (RANCH-132) |
| `chat/chat.tool.ts` | `admin` | `chats`: Owner, Admin |
| `chat/myChat.tool.ts` | `person` | `me/chats`: User. The person's own conversations; there is no argument that names a person, and a conversation that is not theirs is not found. Through an agent that is not the Ranch assistant, only the person's conversations with that agent: the answer stays in that agent's transcript, which its managers read. Read-only: rating an answer stays in the console (RANCH-133) |
| `integration/integration.tool.ts` | `person` | `integrations`: the caller's own accounts. Connecting one is refused below Admin in the service, by the account as it is now: its credential is read for every agent of the installation (RANCH-79) |
| `llm/llm.tool.ts` | `admin` | `llms`: no role stated |
| `log/log.tool.ts` | `manage-agent` | `agents/:agentId/logs`: Admin by default, `@ManagesAgent` |
| `mcpServer/mcpServer.tool.ts`, `mcpServer/mcpProbe.tool.ts`, `mcpServer/oauth/mcpOauth.tool.ts` | `admin` | `mcp-servers`: Owner, Admin |
| `paddock/evaluation/evaluation.tool.ts`, `paddock/scenario/scenario.tool.ts` | `admin` | `paddock-evaluations`, `paddock-scenarios`: no role stated |
| `rancher/rancher.tool.ts` | `admin`; `manage-agent` for `restart_agent`, `update_agent`; `reader` for `list_agents`, `get_agent` (`GET agents`, `GET agents/:id`: User); `owner` for `set_agent_admin` | `agents`, `templates`, `skills`, `llms`, `settings`, usage: Owner and Admin, or no role stated. `agents/:id/promote-admin`: Owner |
| `reins/knowledge/knowledge.tool.ts` | `everyone` | none: searches the bases of the calling agent |
| `reins/knowledge/knowledgeAdmin.tool.ts`, `reins/source/source.tool.ts` | `admin` | `knowledges`, `knowledges/:id/sources`: no role stated |
| `reins/knowledge/knowledgeDocuments.tool.ts` | `agent` | none: the documents of the calling agent's bases |
| `setting/setting.tool.ts` | `admin` | `settings`: no role stated |
| `setting/githubToken.tool.ts` | `admin` | `settings/github/check`: no role stated |
| `setup/startChecks/startReport.tool.ts` | `owner` | `GET /start-report`: Owner. What the start of the API found and did not stop on, by kind and name, never a value (RANCH-79) |
| `skill/skill.tool.ts` | `admin` | `skills`: no role stated |
| `stats/stats.tool.ts` | `person`; `admin` for `get_installation_stats` | `me/stats`: User. The person's own statistics; there is no argument that names a person. Through an agent that is not the Ranch assistant, the figures are of the conversations with that agent only (`callerKeptToAgent`, RANCH-152), as for `chat/myChat.tool.ts`: a `person` tool that tells what the person said to agents keeps its answer to the agent that asks. `stats/installation`: Owner, Admin. The class has no `isListedForRequest`: each tool is listed by its own audience, and a class-wide check for an operator would take `get_my_stats` away from every User |
| `upgrade/upgrade.tool.ts` | `admin` | `upgrade`: Owner, Admin |
| `usage/usage.tool.ts` | `admin` | `usage/overview`: no role stated |
| `user/agentAccess/agentAccess.tool.ts` | `admin` | `users/:id/agent-access`: Admin. Who may read and change whose access, and the ceiling, are the service's, the same for both |
| `user/apiKey/apiKey.tool.ts` | `admin` | `api-keys`: Owner, Admin. Who is issued a key is `ApiKeyService.issue`'s, the same for both (RANCH-79) |
| `user/mcpConnection/mcpConnection.tool.ts` | `person`; `owner` for `list_mcp_connections`, `revoke_mcp_connection` | `me/mcp-connections`: User, the caller's own MCP clients. `mcp-connections`: Owner, everybody's. Creating a connection has no tool: its key is shown once in the console, and a key said in a chat stays in the conversation (RANCH-121) |
| `user/user/user.tool.ts` | `admin`; `owner` for `set_user_role`, `delete_user` | `users`: Admin. `users/:id/role` and `DELETE users/:id`: Owner |

A route that states no role asks for Admin: `RolesGuard` is a global guard
and that is its default (CLEAN-232), so "no role stated" and "Owner, Admin"
are the same audience. An agent runtime's own token is an `Agent` on routes
whatever roles it carries, so the Ranch admin agent reaches none of these
routes over REST: its power exists through these tools only, where the
party is checked.
`api/src/slices/mcp/toolAudience.spec.ts` pins this table and the list of
`manage-agent` tools: a new tool file, or a changed audience, fails it until
the tables there are updated.

### What the assistant offers a person: the grant

A third question, asked only when a signed-in Admin or User talks **through
the Ranch assistant** (CLEAN-240, `api/src/slices/user/assistantAccess/`): of
the tools their audience admits, which ones were they given. The Owner sets
it per role (default: Admins everything, Users Basic) and per account, as a
level or a custom pick.

- It only takes away. The audience filters first; `AssistantToolPolicyService`
  is a `CallerToolPolicy` the catalogue asks afterwards, for `tools/list` and
  `tools/call` alike. Nothing in a setting can give a role what it does not
  have. The policy is registered on the application's one `ToolCatalogService`
  at start, and the MCP handler lists from that same instance: a catalogue
  built anywhere else knows no policy and narrows nothing.
- One thing it does open, inside the role's ceiling (CLEAN-254): a
  `manage-agent` tool ticked in a custom pick works for a person who manages
  no agent, on the agents they reach. A built-in level opens nothing. See "Managing one agent". A setting never
  decides which agents; the access lists do.
- Within whoever ticked it (RANCH-8, owner decision C10). The account row
  keeps who stated the pick in force (`grantedById`); the Owner's pick,
  the role's and a trusted party's carry nobody. An ability an Admin ticked
  works only on agents that Admin reaches **at the time of the call**, and on
  none once that Admin is gone, disabled or a User. The MCP handler notes the
  granter beside the granted names (`IAssistantGrantResolver.grantedByFor`),
  `manageCaller` puts it on the party as `grantedBy`, and `canManage`
  asks `IAgentReach.granterReaches`. Refused for that reason alone, the
  tool answers `{ error: "<title> through the assistant does not cover agent
  «<name>». Ask the Owner.", reason: "not_covered" }` (`agentNotFound`
  asks `grantNotCoveringRefusal` after `ownerOnlyRefusal`): it names the
  ability and the agent the person already sees, never who ticked it or
  what they reach. A tool with a "not found" of its own asks it too, as
  `peerAdmin.tool.ts` does.
- A level is a rule over a tool's `topic`, `effect` and audience
  (`assistantLevels.ts`): **Basic** = every `read` plus every `person` tool;
  **Standard** = Basic plus `write` in agents, agent workspace, knowledge,
  skills, peers and paddock; **Full** = everything. A new tool lands in the
  right levels by itself; `mcp/assistantGrant.spec.ts` holds one named tool
  per area to it.
- Not governed: the Owner, the assistant acting for itself, a guest, a person
  calling the MCP endpoint with their own console token, any other agent, and
  the tools of audience `everyone` and `agent` — the assistant needs those to
  hold any conversation.
- `get_my_assistant_access` (`person`) is always listed for a person and
  cannot be switched off. It says what their role has and their setting
  leaves out, so the assistant can answer "that is not included for you, the
  Owner decides" instead of "I have no such tool". The guidance is in that
  tool's description, not in the assistant's `SOUL.md`: a description reaches
  a running pod with the next `tools/list`, an agent-owned file does not.
- Whether a person has the assistant at all is the same setting's switch,
  and it is asked through reach (below): the assistant is not an entry in the
  access lists, and `set_user_agent_access` refuses its id.

### Which agents: reach

The audience says what kind of caller may use a tool. Which agents it may
use it on is a second question, answered by the access lists of CLEAN-231
(`AgentAccessService`, `api/src/slices/user/agentAccess/`): a person whose
role is Admin or User reaches an agent unless it is on their denied list, or
their allowed list is not empty and does not hold it. The Owner, a trusted
agent and every caller that is not a person reach every agent.

The caller of that question is the party the call is made for,
`callerParty(httpRequest)`, so an Admin asking through the assistant is
limited exactly as in the console. Three shapes, the same as on the routes:

| The tool | Does |
|---|---|
| lists agents, or rows that belong to agents | `const reach = await this.access.reachableIds(callerParty(httpRequest))`, then `reach.filter(rows, (row) => row.agentId)`; a list paged in the database passes `reach.where()` to its gateway as `agentScope`. Totals are summed after the filter |
| takes an agent id and is not `manage-agent` | finds the agent, then `await this.access.reaches(callerParty(httpRequest), id)`; when either fails, `return agentNotFound(httpRequest, id)` |
| takes the id of a record that belongs to an agent (a chat, an evaluation, a scenario) | loads the record, asks `reaches` about its `agentId`, and answers the tool's own "not found" for the record |

A `manage-agent` tool needs none of this: `AgentPermissionService.manageable`
already asks the lists (they are its `IAgentReach`).

An agent the caller does not reach is an agent that does not exist: the same
words as for an id that names nothing, never the agent's name, and nothing
read or changed before the answer. The one agent a refusal names is one the
caller does reach: the Ranch assistant, which a `manage-agent` tool refuses
anybody but the Owner with "only the Owner can restart, stop or change it"
and `reason: "owner_only"` (CLEAN-263, "Managing one agent"), and a chat
tool with "only the Owner can read its conversations" (CLEAN-267, "Reading
the assistant's conversations"). With the assistant switched off for a
person it is out of their reach, and not found like any other. `api/src/slices/mcp/toolReach.spec.ts`
runs every tool that lists agents or takes an agent id as an Admin limited
to two agents of three and holds each of them to that; a new such tool joins
its tables.

#### A narrowed result says so (CLEAN-268)

An Admin limited to one agent asked for the incidents of the last month.
`list_agent_incidents` answered an empty list, correctly: the two incidents
were on agents that Admin does not reach. The assistant said "there are no
incidents", which is a statement about the installation and was false.
Filtering was right; a result that does not say it was filtered is read as
the whole.

So a tool that lists or sums ACROSS agents and narrows by the caller's lists
adds one field, when and only when the lists narrowed something:

```json
{
  "incidents": [],
  "more": false,
  "scope": "Only the agents this person can use are covered. That is an access limit: other agents may have records this result does not show."
}
```

- One constant, one helper: `...accessScope(reach, namedAgentId)` from
  `#/mcp/tooling`, spread into the result, where `reach` is what
  `reachableIds(callerParty(httpRequest))` returned. It asks
  `reach.unrestricted`, which the reach already knows: no query.
- Absent for the Owner, the assistant acting for itself, a person whose
  lists limit and deny nothing, and a call that named one agent. Present
  when an allowed list limits, when an agent is denied, and when the
  assistant is switched off for the person (its records are out of the
  list as well; the sentence does not say whose).
- It names no agent, no id and no number. How many agents exist is what an
  agent out of reach must not tell; how many are covered is what
  `list_agents` answers, and a count repeated in a dozen tools is a dozen
  things to keep true and an invitation to subtract.
- It is not `notIncluded`. That one names an agent the person knows, the
  assistant, and whose its records are; this one names nothing. A result
  may carry both, and a tool computes `scope` from the reach before the
  assistant was taken out of it.
- The description of each such tool ends with `ACCESS_SCOPE_NOTE`.
- A result has to be an object to carry it: `list_paddock_evaluations`,
  `list_paddock_scenarios` and `list_skill_agents` answer
  `{ evaluations | scenarios | agents: [...] }` since this change.
  `list_agents` stays a bare array and carries no field: its rows ARE the
  agents this person can use, and its description says that the list is
  never every agent of the installation. `delete_llm` answers a sentence,
  which names the agents the caller reaches and counts the rest ("2 more
  you cannot see"), before the confirmation and after the deletion.

The tools that carry it: `list_agent_events`, `list_agent_incidents`,
`list_agent_limits`, `list_chats`, `sync_chats`, `list_chat_topics` (its
rows are topics, and which are listed and how many conversations each
counts are of the agents the caller reads; CLEAN-270), `get_usage_overview`,
`llm_usage`, `list_paddock_evaluations`, `list_paddock_scenarios`,
`list_skill_agents`, `get_installation_stats` (which asks the reach inside
its service, and also answers the structured `reach.limited` its page
reads), `get_user_agent_access` (one account's lists, as far as the caller
can see them; CLEAN-284). `mcp/narrowedLists.spec.ts` reads the source of every
`*.tool.ts` for the tools whose method asks `reachableIds`, itself or
through a helper of its class, and fails until each is filed there: as a
list that carries the field, or with the reason it needs none.

| Tools | How reach is applied |
|---|---|
| `list_agents`, `get_agent` (`reader`) | only reached agents; an agent the caller may not manage comes as its reader view (no `config`, credential, knowledge binding or deploy history); `pinned` is the person's own, and always false for the Ranch assistant (CLEAN-269); the Ranch assistant carries `managedBy: "owner"` for anybody but the Owner (CLEAN-263) |
| `pin_agent` (`person`) | pins for the person the call is made for; an unreached agent is not found; an agent acting for itself is refused. Asked to pin or unpin the Ranch assistant it answers one plain sentence and writes nothing, for the Owner too: "Rancher is the Ranch assistant: it is always first in every agent list, so it is not pinned. Nothing was changed." (`agent/pin/domain/pinRule.ts`, CLEAN-269). Not a refusal and not `owner_only`: nothing is denied, a pin there would do nothing. The consoles offer no pin on it and show none, also to a person who pinned it before; that row stays in `AgentPin`, unread |
| `get_assistant_access`, `set_assistant_role_access` (`owner`); `get_user_assistant_access`, `set_user_assistant_access`, `reset_user_assistant_access`, `list_assistant_abilities` (`admin`); `get_my_assistant_access` (`person`) | no agent id: they are about the one assistant. `AssistantAccessService` asks who may edit whom (an Admin: Users only, and never above the Admin's own grant); a change that takes abilities away answers "who loses what" until `confirm: true` |
| `get_user_agent_access`, `set_user_agent_access` (`admin`) | `AgentAccessService.view` / `adjust` as the party: an Admin sees and may name only agents they reach, and meets the ceiling. What they see is the part of the account inside their view (`visibleOutcome`, and a `sentence` that says "you can see"); `hasEntriesOutsideView` and the sentence say there is more, which the Owner sees, never what or how much; `scope` when the caller's lists narrow something. An agent out of view and an id that names nothing get one answer, byte for byte, which says it is one of the two and that nobody can tell which (CLEAN-284) |
| `create_api_key` (`admin`) | no agent id, and that is the point: a key is not held to the agents of the account that issued it (it mints embed tokens for any agent and posts events for any agent id). So `ApiKeyService.issue` asks the reach of the person the call is made for, as the account is today (`liveAccount`): an Admin with an allowed list, with one agent closed or with the assistant switched off is issued none (`code: "KEY_ISSUER_LIMITED"`, "Ask the Owner to issue it"), and the scopes `admin` and `embed:mint-admin`, whose holder acts as an administrator of every agent, are issued for the Owner only (`KEY_SCOPE_OWNER_ONLY`, with `reason: "owner_only"`). The key is recorded under the person, not under the assistant; the assistant acting on its own counts as the Owner and is recorded as `agent:<id>`. Keys that exist are not revoked and not narrowed at use: the start report names the ones the rule would not issue today (`ApiKeyStartCheckService`). `list_api_keys` and `revoke_api_key` are as they were |
| `get_user_templates`, `set_user_templates` (`admin`) | `TemplateAccessService.view` / `replace` as the party (RANCH-62): a User account's templates are the Users audience plus its added and minus its taken-away exceptions. An Admin names only templates they can see (RANCH-61's rule); entries about others are kept and never shown. The Ranch assistant's own template is in no User's offer (RANCH-117): it is not shown here, naming it reads as not found, and an exception stored about it earlier stays stored. Taking away a template the user built agents from changes nothing and names them; `agents: "deny"` needs `confirm` and goes through `AgentAccessService.adjust` |
| `get_user_agent_quota`, `set_user_agent_quota`, `get_role_offer`, `set_role_agent_quota` (`admin`; the last two Owner only) | `AgentQuotaService` (RANCH-62): a User's quota is their own number or the User role's (0 until the Owner sets it); a number below what they own is saved and the answer says by how much |
| `set_template_audience` (`admin`) | `TemplateAudienceService.change` (RANCH-61): only the template's creator or the Owner; lowering it from users while Users own agents built from it names them first; `agents: "deny"` needs `confirm` |
| the 35 `manage-agent` tools | through `manageable`; the Ranch assistant, for a person who reaches it, is refused as the Owner's and not as not found |
| `list_agent_limits`, `list_skill_agents`, `get_usage_overview`, `llm_usage`, `list_paddock_evaluations`, `list_paddock_scenarios` | filtered; usage totals are of the reached agents; `scope` when the lists narrowed something. All but `list_skill_agents` also leave out the Ranch assistant for anybody but the Owner and say so in `notIncluded` (CLEAN-268) |
| `list_chats`, `list_agent_events`, `list_agent_incidents` | `agentScope` in the query; an `agentId` argument is checked; `scope` when the lists narrowed something and no agent was named. `list_chats` also leaves out the Ranch assistant for anybody but the Owner, says so in `notIncluded`, and names the agent of each row |
| `list_chat_topics`, `merge_chat_topics` (`admin`) | no agent id: the topics of the conversation summaries (CLEAN-270). Conversations are counted with `agentScope` in the query, the scope `list_chats` uses; for a caller that scope narrows, a topic with no conversation in it is not listed and cannot be merged ("Topic … not found"), and the keys folded into a topic (`merged`) are left out of the list: only a caller who reads every conversation is given them. `list_chat_topics` carries `scope` when the lists narrowed something, an empty list included; it also leaves the Ranch assistant's conversations out of every count for anybody but the Owner and says so in `notIncluded`. `merge_chat_topics` names two topics and lists nothing, so it carries neither field; it changes the vocabulary for everyone, has no console screen and no tool that takes it back, so it is `destructive` and waits for `confirm: true` |
| `get_my_stats` (`person`) | the statistics of the person the call is made for, over the agents that person reaches now: a conversation with an agent taken away is in no figure, and a colleague the person does not reach is counted but not named. What the conversation summaries say (CLEAN-270: `summaries`, `board.resolved`, `topics`, `outcome`, `openQuestions`) is read for that person's conversations of the period by id, with `agentScope` in the query, so a summary of a conversation with an agent taken away is in no count, no topic and no question. The main questions it carries are that person's own and nobody else's, whatever the agent's token is: it is the one statistics answer with a person's words in it. Topics are named in English, a tool call having no `Accept-Language`. With `summaries.enabled` false those parts are empty, and the description tells the agent to say "not produced", not "none"; with `summaries.topicsReady` false (no topic vocabulary yet) `topics` is empty and no open question has a topic, and the description tells it to say that topics are not set up yet |
| `get_installation_stats` (`admin`) | the installation's statistics over the agents the party reaches: usage rows are filtered as in `get_usage_overview`, conversations, people, ratings and incidents take `agentScope` in the query, refusals are asked for the reached agents only. Every total is summed after that, `reach.limited` says the answer is a part (and the tool adds `scope`), and an agent outside the reach is in no list. The Ranch assistant, for anybody but the Owner, is in no conversation figure and, since CLEAN-268, in no token, call, cost, projection or refusal figure either: `reach.ownerOnly` names it and the tool adds `notIncluded`. Its incidents are listed. A deleted agent's spend is shown to the Owner, a trusted party and an account whose access nobody ever edited, and to nobody else (RANCH-79: an account with lists on record reads these records for agents that still exist, see `docs/statistics.md`). The share left open (CLEAN-270: `open` out of `summarised` in each `quality` row) is counted with the scope the conversations beside it have, so it leaves out the Ranch assistant for anybody but the Owner; it is two numbers per agent, and no question, topic or name comes back for any caller. `summaries.enabled` false means the two are 0 because nothing was counted, and the description tells the agent to say so |
| `agent_usage`, the four share-link tools, `sync_chats`, `start_mcp_oauth`, `run_paddock_evaluation`, `list_agent_paddock_scenarios`, `create_paddock_scenario`, `generate_paddock_scenarios` | the agent id is checked. `agent_usage` and the four paddock tools answer `reason: "owner_only"` for the Ranch assistant to a person who has it (CLEAN-268) |
| `get_chat`, `get_chat_messages`, `summarize_chat`, `export_chat`, the paddock evaluation tools by id, `get` / `update` / `delete_paddock_scenario` | the record's agent is checked. A chat of the Ranch assistant is the Owner's to read: the four chat tools, and `list_chats` / `sync_chats` by its agent id, answer `reason: "owner_only"` to a person who has the assistant. So do the paddock tools for an evaluation or a scenario of it (CLEAN-268) |
| `delete_llm` | names the agents that would lose their model, or lost it, only when the caller reaches them; the rest are counted |
| `restart_template_agents`, `redeploy_skill_agents` | an agent the caller may not manage is skipped and counted, never named |

One class, one audience, with a method-level exception where one route of a
controller is narrower than the rest, or where a class holds fleet tools
next to tools that name one agent. Split classes when a slice needs two
unrelated audiences (as `peer/` does).

### Whose colleague

A connection from agent A to an agent B of this Ranch exists for a person
only when that person reaches B (CLEAN-236). Every tool and route that lists,
names or uses a connection asks `PeerAccessService` for the party the call is
made for, and gets one of three answers per connection
(`agent/peer/domain/peerAccess.ts`):

| answer | when | what the caller gets |
|---|---|---|
| `full` | the person reaches B; or, for an agent outside this Ranch, the connection is shared, is theirs, or they manage A | the connection as it is |
| `masked` | they do not reach B, and somebody who manages both agents opened the connection to visitors | "A colleague": skills only, no name, id, address, status or description. It can be asked, and neither removed nor closed |
| `hidden` | anything else | nothing, in the words used for a connection that does not exist |

A guest and a peer party with nobody behind it reach no agent, so they are
served by open connections alone. An agent outside this Ranch that a person
added from the chat without managing A is theirs (`ownerUserId`) and serves
their turns only; one added by somebody who manages A is the agent's.

A tool that names a connection therefore never reads the row and then decides:
it asks for the caller's view and treats `hidden` as absent. The specs that
pin it are `peerAccess.spec.ts`, `peer.service.spec.ts`, `askAgent.tool.spec.ts`
and the scenarios in `specs/033-identity-boundaries/e2e/`.

## Destructive tools

```ts
parameters: z.object({
  id: z.string(),
  confirm: z.boolean().describe('Set true only after the person confirmed in the chat.'),
}),
…
const agent = await this.agents.findById(id);
if (!agent) return agentNotFound(httpRequest, id);
const refusal = confirmed(args, `delete agent «${agent.name}» and its workspace`);
if (refusal) return refusal;
```

The API cannot see the chat; the argument is the only server-side proof that
the model went through a confirmation step. The description ends with
`CONFIRM_SENTENCE`. Mark `destructive: true` on anything that deletes,
revokes, replaces wholesale, changes a role, restarts a fleet or interrupts
work.

A call that leaves a required `confirm` out reaches the tool with
`confirm: false` (RANCH-79): the dispatcher refuses every other missing
argument itself, and reads this one as "not confirmed", so that the answer is
the tool's own sentence, said after it has found what the call is about:
"This will delete agent «support-bot» and its workspace. Ask the person to
confirm, then call again with confirm: true." A `confirm` that is not a
boolean is refused like any argument of the wrong type.

### Confirm by proposal (writes the person must see first)

A write whose *content* matters — a file edit, an import — refines the rule
(CLEAN-112, `agent/file/file.tool.ts`): the first call, without `confirm`,
**creates a proposal** (`FileProposalService`) and returns `{ proposalId,
status: 'pending' }`; the person sees a card in the chat with the diff and
Apply / Edit / Skip. The confirming call carries `confirm: true` **and** that
`proposalId`, and applies exactly that proposal — so a yes for one change can
never be spent on another, and the console's Apply and the agent's confirm
meet in the same service. Use this shape whenever the person needs to see
what will be written, not only that something will be.

| Tool (topic `agent_workspace`) | Backing |
|---|---|
| `list_agent_files`, `read_agent_file` | `IFileGateway.list` / `readRange` (same slices as the console) |
| `write_agent_file`, `create_agent_file` | `FileProposalService.propose` → `apply` (confirm by proposal) |
| `import_agent_files` | `WorkspaceArchiveService` + `FileProposalService.proposeImport` → `apply`; an archive comes as a chat attachment or an https link — the local file picker stays in the console, as its description says. Plain attachments (`attachmentIds`, CLEAN-192) go through `resolveSelectedFiles`: matched by exact file name, replaced on a unique match, added to `targetFolder` on none, and an ambiguous name comes back as `needs_choice` for the agent to ask about before anything is staged |

The Skills library (CLEAN-205) follows the same rule for its two new
capabilities: the group a skill belongs to travels through `create_skill` and
`update_skill` (`group`, same enum as the DTOs), and the shared display order
has `reorder_skills` (topic `skills`, audience `admin`), which calls the
`SkillOrderService` the console's `PATCH /skills/order` uses — a concurrent
console save surfaces as the same 409 and the tool says "try again". The order
is the library's only; it never changes what agents or templates receive.

Request limits (CLEAN-224) refine the rule the other way: `confirm` depends on
the *direction* of the change. Setting limits for the first time or lowering
them protects the agent and goes through at once; raising or removing any of
them — switching limits off included — lets more through and waits for the
person, with the refusal naming the exact change ("raise the limit per hour
from 100 to 200"). The tool is `destructive: true` so the boot check
guarantees the parameter, and `loosenedWindows` decides whether a call needs it.
Visibility follows the same direction: making a private agent public opens it
to anonymous visitors and waits for the person; making it private does not.

Audience: `admin` for the fleet view, as its route. The three tools that
name one agent are `manage-agent`: they resolve the agent, by id or by name,
only among the agents the caller may manage, so a limit on the Ranch admin
agent is the Owner's to change.

| Tool (topic `agents`) | Backing |
|---|---|
| `list_agent_limits` | `AgentLimitService.summary` over `IAgentGateway.findAll`, as `GET /agent-limits` does, joined with each agent's name, `isPublic` and limit values: `enabled`, `atLimit`, `needsLimits` per agent, plus `atLimitNow` and `publicWithoutLimits` as lists of names. No usage figures |
| `get_agent_limits` | `AgentLimitService.snapshot` (what `GET /agents/:id/load` shows): limits, `needsLimits`, the three windows, requests in progress, refusals in the last hour — total, by window, and when the latest was — operator and agent-to-agent traffic as `notCountedLastHour`, 30-day peaks, and the last hour as `lastHour.activeMinutes`: only the minutes that saw traffic, not sixty rows. Counts only — nothing about who sent a request |
| `set_agent_limits` | `resolveLimitChange` → `AgentLimitService.setLimits`, as `PUT /agents/:id/limits` does; the three refusal codes come back as `{ error, code }` with the sentence to relay. A public agent cannot be left without a limit, confirmed or not |
| `set_agent_visibility` | The save of the Access and Request limit blocks of the agent Overview, as `PUT /agents/:id` does it: `resolveLimitChange` → `AgentLimitService.setLimits` (only when the call names a limit) → `IAgentGateway.update` with `isPublic` and, when given, `allowedOrigins`. Origins are tidied like the form (trim, trailing slash) and must be scheme + host + optional port, the host optionally starting with `*.` for any subdomain (`domain/origin.ts` of the agent slice), else `ORIGIN_INVALID`. Going public without a limit is refused with `PUBLIC_AGENT_NEEDS_LIMITS`, confirmed or not. `confirm` when a private agent becomes public or a limit is raised or removed. It restarts nothing: the result carries `restartSuggested` when the flag or the origins changed, as the console marks a pending restart, and points at `restart_agent` |
| `set_landing_agent` | Audience `admin`, not `manage-agent`: the landing is the installation's front page, so a person who created an agent cannot put it there. `PUT /agents/:id` with `isFeatured`: `IAgentGateway.update` moves the flag off the agent that had it in one transaction (`domain/featuredAgent.ts` of the agent slice). A private agent is refused with `FEATURED_NEEDS_PUBLIC`, and taking the landing from an agent the caller cannot manage with `FEATURED_HELD_ELSEWHERE`. `confirm` when another agent is on the landing now; the question names it. `featured: false` takes the agent off. The result names the agent replaced and says when the agent has no allowed origin. `list_agent_limits` carries `isLandingAgent` per agent and `landingAgent` |

`set_agent_visibility` is a tool of its own rather than two more fields on
`update_agent`: that one takes an id only, has no `confirm`, and lives in
`rancher/`, away from the rule and from `loosenedWindows`. Folding visibility
in would have made renaming an agent a destructive call.

## Secrets

**A stored secret is write-only, for everybody, the Owner included**
(CLEAN-275). No route, tool, preview, export, log or error message returns a
stored secret's value or any part of it: no prefix or suffix, no length, no
hash. An answer says whether one is set (`apiKeySet`, `authValueSet`,
`botTokenSet`, a setting's `set`, an env entry's `withheld`) and, where the
row has it, when it last changed. What needs the value server-side still gets
it: a pod's env and `MCP_SERVERS_B64`, the API's own clients, and the runtime
reading its own `GET /agents/:id/mcps` with its own token.

One place: `#/setup/writeOnly` (`writeOnly`, `envAsRead`,
`runtimeServersAsRead`, `scrubSecrets`, `secretWrite`). Each slice names its
fields once and answers through its presenter: `llmAsRead`,
`mcpServerAsRead`, `agentChannelAsRead`, `settingAsRead`,
`agentEnvAsRead`, `manifestAsRead`. Reading is default-deny: a setting's
value is shown only for a key the catalogue files `secret: false`, an env
value only for a name in `AGENT_ENV_SHOWN`; an unknown key or name is
withheld, not passed through.

Writes, on every form, route and tool: an omitted or empty secret field
keeps the stored value (a form is never filled with it, so an untouched
field arrives empty); a new value replaces it; `null` clears one that may be
empty (a tool server's credential). A required secret (a model key, a bot
token) is not cleared; the row is deleted. A secret setting is cleared with
`DELETE /settings/:group/:name` (`delete_setting`).

Parameters may carry secrets. Results never do: answer through the slice's
presenter and acknowledge "set" operations without echoing the value. A
provider's error is passed through `scrubSecrets`, which removes the value
and anything shaped like a key ("Incorrect API key provided: sk-…abcd").
The exceptions are credentials minted for the caller and handed over once:
`create_api_key` (exactly as the console does), the extension token, an
embed token. `api/src/slices/mcp/tool-secrets.spec.ts` feeds every tool that
takes or lists a credential a sentinel and asserts it never comes back, the
Owner's call included — add your tool there. An address that carries a
credential is a secret too: the browser tools answer an open and a reset
with the session and the view link, never the pool's control address, whose
query holds the pool's token (RANCH-79).
`api/src/slices/setup/writeOnly/writeOnly.census.spec.ts` reads the slices
and fails on a credential-shaped DTO field nobody filed, a response DTO that
declares a stored secret, a catalogued setting or a pod env name that looks
like a credential and is shown, a route or a tool that answers a
secret-bearing gateway's row without a presenter, and a route or a tool that
holds the raw workspace gateway without being filed.

### Secrets kept in the workspace (RANCH-8)

Some secrets live as files in the agent's workspace: `data/secrets/` (the
agent's and each person's secrets, tool-server sign-ins), `data/channels/`
and the legacy `data/channels.json` (a messaging bot's token),
`browser-state/` (people's browser cookies). The Files routes, the import
routes, change proposals, the sync guard, the open link and the file tools
hold `WorkspaceFiles` (`agent/file/domain/workspaceFiles.ts`), never the raw
`IFileGateway`. Through it those files are write-only for everybody, the
Owner and the assistant included, however the path is spelled (case, `./`,
`//`, a backslash, `%2F`): a list leaves them out without a mark, a read, write,
delete or open link answers `SECRET_STORE_REFUSAL` (403 on a route,
`err()` from a tool), a folder delete leaves them be, an export skips them
unread and adds `SECRET_STORES_NOT_EXPORTED.txt`, and an import neither
writes one nor removes one in replace mode. They change through the
Secrets and Connections settings only. A new route or tool that needs the raw
gateway is filed in the census with the fixed paths it touches;
`api/src/slices/mcp/tool-secrets.files.spec.ts` plants a sentinel in each
store and walks the file tools.

## Tests

`<name>.tool.spec.ts`, jest, in the style of `peerAdmin.tool.spec.ts`:
listed / not listed per audience; one happy path per tool asserting the
gateway call and the result; not-found with the next move; every destructive
tool refuses without `confirm` and touches nothing; no secret in any result.

A spec builds its request by hand, and a request from an agent that names no
party is a guest's. So say who the call is for, with the helpers of
`api/src/slices/mcp/testing.ts`:

```ts
const request = (roles: UserRoleTypes[]): Request =>
  ({ user: { sub: 'agent:agent-ops', email: '', roles } }) as unknown as Request;

const operator = () => asTrustedAgent(request([UserRoleTypes.Owner]));   // the agent, for itself
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));
const answeringUser = () =>                                              // the same agent, answering a User
  asPerson(request([UserRoleTypes.Owner]), UserRoleTypes.User);
```

The case that matters most for an `admin` or `owner` tool is the last one:
the agent's token carries Owner, the person does not, and the tool refuses.

Run jest directly — `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path>`.
Never `bun run test` while a dev API is running.

## Why "after restart" appears in the panel

A pod reads its tool list once at boot. When the API ships a new tool, the
running pod does not have it until a restart; the API records what each pod
was last told (`AgentToolListing`) and the panel marks the difference. That is
expected after every deploy that adds tools — the Restart button in the panel
clears it.

## Keeping this rule where coding agents look

`CLAUDE.md` states the rule and links here. The graft skill
(`.claude/skills/graft/SKILL.md`) carries a short pointer block between
`<!-- ranch:agent-tools:start -->` and `<!-- ranch:agent-tools:end -->`.
`graft init` rewrites that file; `node scripts/ensure-agent-tools-rule.mjs`
puts the block back (it is idempotent and `make init` runs it).

## Review checklist

- Is every route the PR adds filed in
  `api/src/slices/mcp/toolCoverage.table.ts`, with the tool that does the
  same, the reason it stays in the console, or a gap with its task
  (RANCH-122)? `toolCoverage.spec.ts` fails until it is. What the spec
  cannot judge is whether a `consoleOnly` reason is true: read it.
- Does the PR add or change a console capability? Then: is there a tool, in
  the slice, with topic/title/template/effect, gated to the right audience,
  with a spec?
- Is each new tool's `effect` right? A tool that stores, starts, sends or
  mints anything is a `write`. Filed as a `read` it lands in the assistant's
  Basic level and reaches people who were only given "see and ask".
- Which audience does each new tool declare, and does the console route
  agree? Read the controller's `@Roles` next to the `@ToolAudience`. A tool
  wider than its route is a hole; a tool narrower than its route says why.
- Does any tool take the person as an argument (`userId`, `subject`)? It
  should take them from `requirePerson`, or check the argument against the
  party: anybody but the Owner names only themselves (their id, or
  `clientIdOfAccount`), never another person and never a reserved id
  (RANCH-8: `start_mcp_oauth` let an Admin connect their own outside
  account under the Owner's subject).
- Does the tool read or write workspace files? Then it holds
  `WorkspaceFiles`, not `IFileGateway`, and the secret stores stay
  write-only through it (see "Secrets kept in the workspace").
- Does the spec call the tool as the Ranch admin agent answering a User, and
  is it refused?
- Does the tool list agents, take an agent id, or take the id of something
  that belongs to an agent? Then it asks `AgentAccessService` for the party
  the call is made for (see "Which agents: reach"), answers an unreached
  agent as one that does not exist, and is in `toolReach.spec.ts`.
- Does the tool name one agent? Then it is `manage-agent`, it resolves the
  agent with `AgentPermissionService.manageable`, answers a null with
  `agentNotFound` (or asks `ownerOnlyRefusal` before a "not found" of its
  own), and is in the walk of `assistantGrantReach.spec.ts`: an Admin and a
  ticked User get the owner-only sentence for the Ranch assistant, and "not
  found" for an agent out of reach in the same words as for an id that does
  not exist.
- Does the tool read what people said to an agent, or leave the Ranch
  assistant out of what it reads for anybody but the Owner? Then asked for
  the assistant it answers `agentNotFound(httpRequest, id, kind)` or
  `ownerOnlyRefusal(httpRequest, id, kind)` with a kind whose sentence fits
  what the tool does, a list over every agent says what it left out
  (`notIncluded`), each row names its agent, and the tool is walked by
  `assistantConversations.spec.ts`.
- Does the tool list or sum across agents? Then its result is an object, it
  spreads `accessScope(reach, namedAgentId)` into it, its description ends
  with `ACCESS_SCOPE_NOTE`, and it is filed in `narrowedLists.spec.ts`,
  which fails on a tool that asks `reachableIds` and is not.
- Does the tool return records about an agent (what it spent, how it is
  limited, how it was tested), as opposed to the agent? Then it reads
  through `reach.forRecords()`, answers the Ranch assistant with the kind
  `'records'` or `'evaluations'`, a list says what it left out
  (`ownerOnlyLeftOutField`), and the route beside it carries
  `@AgentScoped(source, { records: true })`.
- Does the tool change something about an agent without going through
  `manageable`? Then either it is the person's own (a pin, their own
  account) or it asks `reach.forChanges()` and answers the assistant with
  the kind `'change'`; either way it is filed in the last table of
  `narrowedLists.spec.ts`.
- Does the tool write to a template, a skill, a tool server, a model
  credential, a knowledge base or its documents, or to anything else an
  agent's pod is assembled from? Then it asks `builtFromRefusal` before it
  writes and before `confirm`, the route beside it carries
  `@ChangesAssistantIngredient` or calls `assertMayChange`, and both are
  filed in `assistantBuiltFrom.spec.ts` and `assistantBuildRoutes.spec.ts`.
  A write that finds its target by a name or a manifest asks about the row
  it found.
- Does the code read a setting? Then it reads through `ISettingGateway`,
  never the table, and the work it belongs to says whom it is for
  (`servingAssistant` / `servingAgentId`, or an HTTP request, which the
  interceptor declares). `assistantSettings.spec.ts` fails on a file that
  reads `prisma.setting`, on a deploy step that reads undeclared, and on a
  deploy that reads a group outside `APPROVED_SETTING_GROUPS`. Does it
  write one for a person? Then through `writeSettingBy`.
- Does the tool list, name or use an agent's colleagues? Then it takes the
  caller's view from `PeerAccessService` (see "Whose colleague"), answers a
  hidden connection as one that does not exist, and a masked one without its
  name, id or address.
- Does anything destructive lack `confirm`?
- Does the tool use an argument its `parameters` do not declare, or declare
  anything but a plain `z.object`? A tool receives only what its schema
  declares: the dispatcher drops every other key and refuses a declared one
  of the wrong shape before the tool runs. An argument without a fixed list
  of keys (a record, a value of any shape) is listed with its reason in
  `tool-arguments.spec.ts`, and the tool checks what it holds before passing
  it on.
- Does any result, route answer, preview or error carry a stored secret, or
  a part of one, to anybody, the Owner included? A tool never returns a
  stored secret. A new secret field is named in `SECRET_FIELDS`, answered
  as `<field>Set` through the slice's presenter, kept when a write leaves
  it empty, and filed in `writeOnly.census.spec.ts`.
- Does the tool call the controller's service, or its own copy of the logic?
