# Contract: what a runtime presents to the API (A8)

Today thirteen surfaces (service routes and the agent socket) accept the installation-wide hub key and take the agent, and sometimes the person, from the request. Every pod already holds its own agent token (`RANCH_API_TOKEN`) and sends it on none of them.

## Three steps

| Step | API | Runtime | An older runtime notices |
|---|---|---|---|
| A (this feature) | accepts the agent's own token on every hub-key surface and prefers it: when present, the agent comes from the token and a request naming another agent is refused. A request with the key alone still works and is logged as a warning naming the agent. | — | nothing |
| Runtime release | — | sends `Authorization: Bearer <its own token>` on every call and in the socket handshake, beside the key | — |
| B (separate pull request, after the warning is silent) | requires the token; the key alone establishes no agent and no person | — | loses its hub socket, usage reporting, and the browser and sign-in tools |

Steps A and the runtime release can go in either order. Step B waits for both and for a silent warning on the installations the team runs.

## Rules that hold from step A on, when the token is present

- The agent is the token's subject. A body, path or query that names another agent is refused.
- A person is established only by an acting token that proves them, never by an id in the request.
- Browser sessions and saved sign-ins are keyed today by the chat sender id, which is not always the account id: the check accepts either form for the proven person, so that existing profiles are not orphaned.
- The token's standing is read from the agent's current row (see A13): a token of a demoted or deleted agent gets an ordinary agent's standing or none.

## What does not change

- The hub key stays as the installation's proof that the caller is one of its runtimes until step B, and after it for surfaces that name no agent.
- The pool's control address is returned only on the agent-token door (A11).
