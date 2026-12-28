# Contract: the connect page

Routes and tools: [api-changes.md](api-changes.md). Data: [../data-model.md](../data-model.md).

## Where it is

| Console | Address | How a person gets there |
|---|---|---|
| `admin` | `/mcp-connections` | A sidebar item "Connect a client" next to "API Keys" (the slice's `plugins/menu.ts`, as `user/apiKey` does). A link "Connect your own client" on the Ranch row of the MCP servers page |
| `app` | `/profile/connect` (`/ru/profile/connect`) | A card "Your clients" on the profile's Account tab: how many are connected, and a button to the page |

Both mount the same component, `McpConnectionProvider`, from the twin
sub-slice `user/mcpConnection`.

## What is on it

1. **Server address**: this installation's tool server, read-only, with a copy button. Comes from the API with the list.
2. **Your connections**: label, the key's last four characters, created, last used, when it ends, Revoke. An expired one is marked and offers Remove. An empty state says what a connection is for.
3. **Connect a client**: the button.
4. One quiet line: a client is held to your role, not to what the assistant offers you.
5. `admin`, Owner only: a second list, everybody's connections, with the person's name and Revoke.

## Connect a client

1. The button opens a dialog: a label ("Laptop, coding agent"), how long it lasts (30, 90 or 365 days; 90 is selected) and which client, of the two the page has steps for. The client choice only picks the steps shown next.
2. "Create key" sends `POST /me/mcp-connections` with the label and the term, under the person's console session.
3. The API makes a random key, stores its hash, its last four characters, the person and the label, and answers with the row and the key.
4. The store upserts the row. The key goes to the open sheet and nowhere else: not into the store, not into the address, not into storage.
5. The sheet shows the key with a copy button, a line that it is shown this once, and the command for the chosen client with the address and the key already in it. It closes only by its own button.
6. Closing it drops the key from memory and reloads the list.

Nothing is created before step 2, and a dialog that is cancelled leaves no row.

## The client's first call

1. The client sends `initialize` to the address with `Authorization: Bearer <key>`.
2. The guard sees the key's prefix on a route marked for client keys, looks the hash up, and reads the account as it is now. No row, a row past its end, or an account that is disabled or gone: `401`.
3. The request goes on as that person with their present role. `lastUsedAt` is written without waiting.
4. `tools/list` answers what that role and that person's access lists allow; `tools/call` follows the same rules as a call through the assistant, `confirm` included.

## Revoke

1. Revoke asks once, naming the label.
2. The store removes the row at once and sends `DELETE /me/mcp-connections/:id`; a failure puts the row back and says so.
3. The client's next request finds no hash and gets `401`.

The Owner's list works the same through `DELETE /mcp-connections/:id`.

## States the page must show

- Loading, an empty list, a list.
- A create that failed: the dialog stays open with the reason, and no row.
- An installation with no public address: the local address, and a line that it works from this machine only.
