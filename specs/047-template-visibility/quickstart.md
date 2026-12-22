# Quickstart: validating template audience (047)

## Prerequisites

A local stack (scratch database, API, admin). Accounts: Owner, Administrators
A and B, User U. Run the migration on a copy of a database with templates.

## Checks

| # | Do | Expect |
|---|---|---|
| 1 | Migrate a database with templates | every old template `admins`, no creator; A and B see all of them, as before |
| 2 | As A, create T1 | Private selected; A sees it with the filled mark; B does not see it in the list, picker or `GET /templates/T1` (404) |
| 3 | As A, raise T1 to Administrators | B sees it with A's initials; B's `PUT /templates/T1` → 403 `TEMPLATE_NOT_YOURS`; B can create an agent from it |
| 4 | As B, `POST /agents` with A's private T2 | 404 "Template not found" |
| 5 | As Owner, open the list | everything, A's private T2 marked "A · Private"; the Owner's own templates have no mark; no All / Mine |
| 6 | As A, with two own templates of five visible | All 5 / Mine 2 |
| 7 | Give U an agent X built from T1 (creator U, set in the DB until RANCH-64), raise T1 to Users, then lower it | warning names X (U); keep: X stays; repeat with deny: U's agent access shows X denied |
| 8 | Ask the assistant, as B, to update A's private T2 | "not found" |
| 9 | Ask the assistant, as B, to update A's T1 (Administrators) | refused, names A |
| 10 | As B, create a template named like A's private T2 | "A template with this name already exists", nothing more |

## Commands

```bash
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent/template src/slices/agent/templateFile src/slices/agent/templateInstall src/slices/rancher src/slices/user/agentAccess
cd admin && bun test slices/agent && npx nuxt typecheck
```

Visual check: templates list, create, a template page as creator and as
another Administrator, the warning dialog; 390 px and 1440 px; console and
network clean.
