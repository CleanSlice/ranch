# UI contract: profile access (048)

Reference: the prototype "Profile · overview" (Access section of cards).
Admin is English-only. Check at 390 px and 1440 px.

## Admin: user profile (`/users/:id`) — `admin/slices/user/user/components/user/item/Provider.vue`

Under the Account card, a section **Access** — "What «first name» can reach.
Open a card to change it." Cards, in this order:

1. **Agent access** — the existing summary (agents reached, assistant level).
   Opening it shows today's `AgentAccessEditor`, unchanged.
2. **Templates** — "Which templates «first name» can create agents from."
   Line 1: "Follows the User role" or "N exceptions". Line 2: "N templates".
   Opening it: the templates the account gets, each with its source (from
   role / added), then the taken-away ones. Add from a picker of the
   templates the editor can see; take away with a row action; clear an
   exception with a row action. Entries that are no longer needed say so.
3. **Agents** — "How many agents «first name» may create." Line 1: "N of M"
   (owned of quota). Line 2: "From the User role" or "Set for «first name»".
   Opening it: a number field, **Save**, and **Use the role's number** when
   the account has its own. Saving below owned shows "«first name» has N
   agents more than this. None are stopped; they cannot create another."

The Templates and Agents cards are shown only for accounts with the User role.
For an Administrator viewing an Administrator, the section shows only what
it shows today.

### The warning when taking a template away

A dialog, shown when the save answers `TEMPLATE_REMOVAL_HAS_AGENTS`:

> **«first name» has agents built from this template**
> «agent 1», «agent 2» — they keep running and stay theirs unless you deny them.
> [Cancel] [Save, keep the agents] [Deny these agents]

With one agent the button reads **Deny this agent**. **Deny** resends with
`agents: 'deny'`; **Save, keep** with `agents: 'keep'`.

## Admin: Settings → Agents — `admin/slices/setting/pages/settings/agents.vue`

Owner only, above the existing forms: **What Users get**.

- **Agents each User may create**: a number field and Save. While 0: "Users
  cannot create agents."
- **Templates offered to Users**: "N templates have the Users audience" and a
  link to the templates list filtered to that audience (specs/047).
- **People who differ from the role**: one row per account from
  `GET /role-offer`, with what differs ("quota 5", "+1 template", "−2
  templates"), each linking to the profile. Empty: "Everybody follows the
  role."

Same shape as `AssistantAccessRoleCard` in Settings → Rancher.

## App: no cluster capacity — deliberate twin difference

Removed for every account: the "N slots free" line in the agents rail
(`Rail.vue`) and the workspace header (`workspace/Provider.vue`), and the free
number and slot scale in the profile's fleet block (`profile/Fleet.vue`). The
fleet block keeps what it shows about the person's own agents.

The admin console keeps cluster capacity as it is. The PR says so in words:
the `agent` slice of the app loses capacity on purpose; its admin twin keeps
it, because there it is an operator's number.
