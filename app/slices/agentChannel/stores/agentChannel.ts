import { ref } from 'vue';
import { defineStore } from 'pinia';
import { createServiceGetter } from '#common/composables/createServiceGetter';
import type {
  AgentChannelService,
  IAgentChannel,
  IAgentChannelInput,
  IAgentChannelState,
} from '#agentChannel/domain';

export type {
  IAgentAnswers,
  IAgentChannel,
  IAgentChannelInput,
  IAgentChannelState,
  IChannelState,
} from '#agentChannel/domain';

const getService = createServiceGetter<AgentChannelService>(
  '$agentChannelService',
);

/**
 * An agent's connections (RANCH-126). Two records per agent (docs/state.md):
 * the list of connected messengers, which calls no provider and which the
 * block in the agent's configuration reads, and the state read, which asks
 * the provider about each stored token and is the window's alone. An agent
 * with no entry has not been read: that is not an empty list.
 *
 * A bot token is never kept here: `save` hands it to the API and keeps the
 * list the API answers, which says only whether a token is stored.
 *
 * Twin of the admin console's store, without the change of who the agent
 * answers (an operator's) and without the restart mark: this console applies
 * a change itself, in the window.
 */
export function agentChannelStoreSetup(service: () => AgentChannelService) {
  const channelsByAgent = ref<Record<string, IAgentChannel[]>>({});
  const stateByAgent = ref<Record<string, IAgentChannelState>>({});
  // The last state read started for each agent: one that answers after a
  // later one is about an older moment and is dropped.
  const stateReads: Record<string, number> = {};
  // Bumped when the account changes: an answer that started for the previous
  // person must not land in this one's store.
  let accountGeneration = 0;

  function resetForAccount() {
    accountGeneration += 1;
    channelsByAgent.value = {};
    stateByAgent.value = {};
  }

  // The last list read started for each agent, bumped by a write too: a
  // read that started before a save and answers after it would put the list
  // from before the save back.
  const listReads: Record<string, number> = {};

  async function fetch(agentId: string): Promise<IAgentChannel[]> {
    const generation = accountGeneration;
    const read = (listReads[agentId] = (listReads[agentId] ?? 0) + 1);
    const list = await service().fetchForAgent(agentId);
    if (generation === accountGeneration && read === listReads[agentId]) {
      channelsByAgent.value = { ...channelsByAgent.value, [agentId]: list };
    }
    return list;
  }

  function dropState(agentId: string): void {
    const next = { ...stateByAgent.value };
    delete next[agentId];
    stateByAgent.value = next;
  }

  // What an earlier read answered is dropped before the request: a row shows
  // only what this one is told, and a read that fails leaves no older answer
  // behind.
  async function fetchState(agentId: string): Promise<void> {
    const generation = accountGeneration;
    const read = (stateReads[agentId] = (stateReads[agentId] ?? 0) + 1);
    dropState(agentId);
    const state = await service().fetchState(agentId);
    if (read !== stateReads[agentId] || generation !== accountGeneration) return;
    stateByAgent.value = { ...stateByAgent.value, [agentId]: state };
  }

  // The API takes the whole set. Every other messenger goes back with an
  // empty config, which keeps its token.
  async function others(
    agentId: string,
    type: IAgentChannel['type'],
  ): Promise<IAgentChannelInput[]> {
    const list = channelsByAgent.value[agentId] ?? (await fetch(agentId));
    return list
      .filter((channel) => channel.type !== type)
      .map((channel) => ({ type: channel.type, config: {} }));
  }

  // A refused write throws before anything here is touched. After one that
  // was taken, what was read about the state is about a set that is no longer
  // stored: it is dropped, and so is the answer of a read still on its way.
  async function write(agentId: string, channels: IAgentChannelInput[]): Promise<void> {
    const generation = accountGeneration;
    const list = await service().setForAgent(agentId, channels);
    if (generation !== accountGeneration) return;
    channelsByAgent.value = { ...channelsByAgent.value, [agentId]: list };
    listReads[agentId] = (listReads[agentId] ?? 0) + 1;
    stateReads[agentId] = (stateReads[agentId] ?? 0) + 1;
    dropState(agentId);
  }

  /** Connects a messenger or replaces its token. A refusal throws. */
  async function save(agentId: string, input: IAgentChannelInput): Promise<void> {
    await write(agentId, [...(await others(agentId, input.type)), input]);
  }

  async function disconnect(agentId: string, type: IAgentChannel['type']): Promise<void> {
    await write(agentId, await others(agentId, type));
  }

  return {
    channelsByAgent,
    stateByAgent,
    resetForAccount,
    fetch,
    fetchState,
    save,
    disconnect,
  };
}

export const useAgentChannelStore = defineStore('agentChannel', () =>
  agentChannelStoreSetup(getService),
);
