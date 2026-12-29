import { ref } from 'vue';
import { defineStore } from 'pinia';
import { createServiceGetter } from '#common/composables/createServiceGetter';
import type {
  AgentChannelService,
  AnswerRule,
  IAgentChannel,
  IAgentChannelInput,
  IAgentChannelState,
} from '#agentChannel/domain';

export type {
  AnswerRule,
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
 * the list of connected messengers, which calls nobody and which the section's
 * count reads, and the state read, which asks the provider about each stored
 * token. The screen renders from both. An agent with no entry has not been
 * read: that is not an empty list.
 *
 * A bot token is never kept here: `save` hands it to the API and keeps the
 * list the API answers, which says only whether a token is stored.
 *
 * A save, a disconnect and a change of rule reach the agent at its next
 * start, so each marks it as needing a restart.
 */
export function agentChannelStoreSetup(
  service: () => AgentChannelService,
  markPendingRestart: (agentId: string) => void,
) {
  const channelsByAgent = ref<Record<string, IAgentChannel[]>>({});
  const stateByAgent = ref<Record<string, IAgentChannelState>>({});
  // The last state read started for each agent: one that answers after a
  // later one is about an older moment and is dropped.
  const stateReads: Record<string, number> = {};

  async function fetchForAgent(agentId: string): Promise<IAgentChannel[]> {
    const list = await service().fetchForAgent(agentId);
    channelsByAgent.value = { ...channelsByAgent.value, [agentId]: list };
    return list;
  }

  function dropState(agentId: string): void {
    const next = { ...stateByAgent.value };
    delete next[agentId];
    stateByAgent.value = next;
  }

  // What an earlier read answered is dropped before the request: a form is
  // made only from the answer of this one (docs/state.md), and a read that
  // fails leaves no older answer behind.
  async function fetchState(agentId: string): Promise<void> {
    const read = (stateReads[agentId] = (stateReads[agentId] ?? 0) + 1);
    dropState(agentId);
    const state = await service().fetchState(agentId);
    if (read !== stateReads[agentId]) return;
    stateByAgent.value = { ...stateByAgent.value, [agentId]: state };
  }

  // The API takes the whole set. Every other messenger goes back with an
  // empty config, which keeps its token and its ids.
  async function others(
    agentId: string,
    type: IAgentChannel['type'],
  ): Promise<IAgentChannelInput[]> {
    const list = channelsByAgent.value[agentId] ?? (await fetchForAgent(agentId));
    return list
      .filter((channel) => channel.type !== type)
      .map((channel) => ({ type: channel.type, config: {} }));
  }

  // A refused write throws before anything here is touched. After one that
  // was taken, what was read about the state is about a set that is no longer
  // stored: it is dropped, and so is the answer of a read still on its way.
  async function write(agentId: string, channels: IAgentChannelInput[]): Promise<void> {
    const list = await service().setForAgent(agentId, channels);
    channelsByAgent.value = { ...channelsByAgent.value, [agentId]: list };
    stateReads[agentId] = (stateReads[agentId] ?? 0) + 1;
    dropState(agentId);
    markPendingRestart(agentId);
  }

  /** Connects a messenger or changes its connection. A refusal throws. */
  async function save(agentId: string, input: IAgentChannelInput): Promise<void> {
    await write(agentId, [...(await others(agentId, input.type)), input]);
  }

  async function disconnect(agentId: string, type: IAgentChannel['type']): Promise<void> {
    await write(agentId, await others(agentId, type));
  }

  /** Records who the agent answers: the state then carries it as `chosen`. */
  async function setAnswers(agentId: string, rule: AnswerRule): Promise<void> {
    const answers = await service().setAnswers(agentId, rule);
    const state = stateByAgent.value[agentId];
    if (state) {
      stateByAgent.value = { ...stateByAgent.value, [agentId]: { ...state, answers } };
    }
    markPendingRestart(agentId);
  }

  return {
    channelsByAgent,
    stateByAgent,
    fetchForAgent,
    fetchState,
    save,
    disconnect,
    setAnswers,
  };
}

export const useAgentChannelStore = defineStore('agentChannel', () =>
  agentChannelStoreSetup(getService, (agentId) =>
    useAgentStore().markPendingRestart(agentId),
  ),
);
