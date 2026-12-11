# Quickstart: validating 049

Prerequisites: local stack as for 047/048 (seed `specs/047-template-visibility/e2e/seed.cjs`), app on 3185 with the API's `CORS_ORIGIN` including it. Owner sets the role quota to 2; Ursula (User) gets "Data analyst" by the Users audience and owns one agent.

| # | Do | Expect |
|---|---|---|
| 1 | As Ursula, `GET /me/agent-offer` | canCreate, quota 2/1, one template |
| 2 | Open `/agents/create` | the form; "1 of 2 agents" |
| 3 | Pick the template, name it, submit | 201; the agent page shows the launch screen |
| 4 | Two submits at once with quota 2/1 | one 201, one `QUOTA_REACHED` |
| 5 | Open `/agents/create` at 2/2 | the closed state, no form; New agent disabled with the reason |
| 6 | Take the template away (048) and open the page with room | "No templates are offered to you yet" |
| 7 | Submit a name one of her agents has | `NAME_TAKEN` under the field |
| 8 | `POST /me/agents` with a template not offered | 404 |
| 9 | As Admin in the app | the form with visible templates and no limit line |
| 10 | Reduced motion on | no ring moves on the map or the preview |

Commands: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent/agent`; `cd app && bun test slices/agent && npx nuxt typecheck && cd .. && bun run i18n:check && bun run locale:check`. Visual check at 390 and 1440 px.
