import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { createServiceGetter } from '#common/composables/createServiceGetter';
import type {
  ICreateMcpConnectionInput,
  ICreatedMcpConnection,
  IMcpConnectionData,
  ISignInRequest,
  McpConnectionService,
} from '#mcpConnection/domain';

const getService = createServiceGetter<McpConnectionService>(
  '$mcpConnectionService',
);

/** A copy of the list with the item back at the place it was taken from. */
function putAt<T>(list: readonly T[], at: number, item: T): T[] {
  return [...list.slice(0, at), item, ...list.slice(at)];
}

/**
 * A person's MCP clients (RANCH-121). One record per connection
 * (docs/state.md): the connect page and the profile's card are two views of
 * `connections`. Twin of the admin console's store, which also holds the
 * Owner's list of everybody's; this console has none.
 *
 * A key is never kept here. `create` hands it to its caller, once, and the
 * store keeps the row, which holds the key's last four characters only.
 */
export function mcpConnectionStoreSetup(service: () => McpConnectionService) {
  const connections = ref<IMcpConnectionData[]>([]);
  // Which of them are the signed-in person's, in the order the API lists them.
  const ownIds = ref<string[]>([]);
  // The address a client connects to; it comes with the person's own list,
  // so it also says that the list has been read for this account.
  const serverUrl = ref<string | null>(null);
  // Bumped when the account changes: an answer that started for the previous
  // person must not land in this one's store.
  let accountGeneration = 0;

  const mine = computed(() =>
    ownIds.value
      .map((id) => byId(id))
      .filter((c): c is IMcpConnectionData => c !== undefined),
  );

  function resetForAccount() {
    accountGeneration += 1;
    connections.value = [];
    ownIds.value = [];
    serverUrl.value = null;
  }

  function byId(id: string): IMcpConnectionData | undefined {
    return connections.value.find((c) => c.id === id);
  }

  // Replaces the row in place so a list keeps its order; a new one goes
  // first, as the API lists the newest first.
  function upsert(incoming: IMcpConnectionData): IMcpConnectionData {
    connections.value = byId(incoming.id)
      ? connections.value.map((c) => (c.id === incoming.id ? incoming : c))
      : [incoming, ...connections.value];
    return incoming;
  }

  // Takes a row out and returns the way back: the row returns to where it
  // stood, unless a fresher read has brought it back already or the account
  // has changed since.
  function takeOut(id: string): () => void {
    const at = connections.value.findIndex((c) => c.id === id);
    const row = connections.value[at];
    if (!row) return () => {};
    const ownAt = ownIds.value.indexOf(id);
    const generation = accountGeneration;
    connections.value = connections.value.filter((c) => c.id !== id);
    ownIds.value = ownIds.value.filter((own) => own !== id);
    return () => {
      if (generation !== accountGeneration) return;
      if (!byId(id)) connections.value = putAt(connections.value, at, row);
      if (ownAt > -1 && !ownIds.value.includes(id)) {
        ownIds.value = putAt(ownIds.value, ownAt, id);
      }
    };
  }

  /** The person's own connections, expired ones included, and the address. */
  async function fetchMine() {
    const generation = accountGeneration;
    const read = await service().mine();
    if (generation !== accountGeneration) return;
    serverUrl.value = read.serverUrl;
    const listed = new Set(read.connections.map((c) => c.id));
    // An own row the API no longer lists was revoked somewhere else.
    const gone = new Set(ownIds.value.filter((id) => !listed.has(id)));
    connections.value = connections.value.filter((c) => !gone.has(c.id));
    // Oldest first, so that new rows end up in the API's order.
    for (const connection of [...read.connections].reverse()) upsert(connection);
    ownIds.value = read.connections.map((c) => c.id);
  }

  /** The row is kept; the key is the caller's to show once and drop. */
  async function create(
    input: ICreateMcpConnectionInput,
  ): Promise<ICreatedMcpConnection> {
    const generation = accountGeneration;
    const created = await service().create(input);
    if (generation === accountGeneration) {
      const { id } = upsert(created.connection);
      ownIds.value = [id, ...ownIds.value.filter((own) => own !== id)];
    }
    return created;
  }

  // The row goes at once and comes back if the API refuses (docs/state.md).
  async function removeThrough(id: string, request: () => Promise<void>) {
    const rollback = takeOut(id);
    try {
      await request();
    } catch (err) {
      rollback();
      throw err;
    }
  }

  /** Revoke one of the person's own: its client's next request is refused. */
  function revoke(id: string): Promise<void> {
    return removeThrough(id, () => service().removeMine(id));
  }

  // Browser sign-in (RANCH-123). Nothing of it is kept here: the request is
  // in the page's address and the answer leaves the page.
  function inspectSignIn(request: ISignInRequest) {
    return service().inspectSignIn(request);
  }

  function decideSignIn(
    request: ISignInRequest,
    answer: { allow: boolean; days?: number },
  ) {
    return service().decideSignIn(request, answer);
  }

  return {
    inspectSignIn,
    decideSignIn,
    connections,
    ownIds,
    serverUrl,
    mine,
    byId,
    upsert,
    resetForAccount,
    fetchMine,
    create,
    revoke,
  };
}

export const useMcpConnectionStore = defineStore('mcpConnection', () =>
  mcpConnectionStoreSetup(getService),
);
