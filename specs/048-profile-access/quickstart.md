# Quickstart: validating profile access (048)

## Prerequisites

- specs/047 built on this branch's base (templates have an audience and a
  creator).
- A local stack: database, API, admin console, app console (the scratch-DB
  recipe the team uses for e2e; never run `bun run test` while the dev API is
  running).
- Accounts: Owner, Administrator A, Users U1 and U2. Templates: T1 and T2 with
  the Users audience, T3 with Administrators, T4 private to Administrator B.
- U1 owns an agent X built from T2 (create it through the API as U1's creator
  until the user-agents spec exists).

## Checks

| # | Do | Expect |
|---|---|---|
| 1 | As A, open U2's profile | Templates: "Follows the User role", 2 templates (T1, T2). Agents: "0 of 0", from the role. |
| 2 | As A, add T3 and take away T1 for U2 | U2 gets T2, T3; card says 2 exceptions. `GET /users/U2/template-access` agrees. |
| 3 | As A, open the add picker | T4 is not offered; `PUT` naming T4 answers 404. |
| 4 | As A, take T2 away from U1 | Warning names X. **Save, keep**: U1 still reaches X. |
| 5 | Repeat 4 on a fresh U1 state, choose **Deny this agent** | U1's agent access shows X denied; X still exists. |
| 6 | Raise T3 to Users (specs/047), reopen U2 | The added T3 entry says it is no longer needed. |
| 7 | As Owner, Settings → Agents, set 2 | Card says 2; U2's profile says "0 of 2", from the role. |
| 8 | As A, set U1's quota to 0 | Saved; "U1 has 1 agent more than this"; X keeps running. |
| 9 | As Owner, Settings → Agents | U1 (quota 0) and U2 (+1 / −1 template) listed as differing. |
| 10 | As A, open Settings → Agents | The What Users get card is absent. |
| 11 | Ask the assistant, as A: "take T2 away from U1" | It names X and asks keep or deny; with deny it asks to confirm. |
| 12 | Open the app console as Owner, A and U1 | No "slots free" or slot scale on the rail, workspace or profile. |
| 13 | Open the admin console as Owner | Cluster capacity shown as before. |

## Commands

```bash
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/user/templateAccess src/slices/user/agentQuota src/slices/user/agentAccess
cd admin && bun test slices/user && npx nuxt typecheck
cd app && bun test slices/agent slices/profile && npx nuxt typecheck && bun run locale:check
```

Visual check (mandatory): profile Access section and Settings → Agents in
admin, the rail and profile in app, at 390 px and 1440 px, against the
prototype; console and network clean.
