import type { IAgentChannel, IChannelState } from '../domain/agentChannel.types';

/**
 * What a connection's row says about its state and what it offers
 * (RANCH-126), worked out in one place. The state is the server's: asked of
 * the provider and of the agent's last start, never guessed from the list.
 * Twin of the admin console's `connectionView.ts`; the words here are keys.
 */
export type ConnectionStateName = IChannelState['state'] | 'checking';
export type ConnectionAction = 'connect' | 'edit' | 'restart' | 'recheck' | 'disconnect';

/** How the window's last state read stands. */
export type StateReadStatus = 'pending' | 'success' | 'error';

export interface IConnectionView {
  state: ConnectionStateName;
  /** A key; `state_refused` names the messenger. */
  wordsKey: string;
  /** A line under the words, where the state needs one. */
  hintKey: string | null;
  /** The bot's username, without the at sign. */
  handle: string | null;
}

/**
 * The username the provider gives now, else the one stored at the last save:
 * a name changed at the provider shows at once, without a new token.
 */
export function botHandle(
  channel: IAgentChannel | null,
  entry: IChannelState | undefined,
): string | null {
  return entry?.botName ?? channel?.config.botName ?? null;
}

/**
 * `entry` is what the last state read answered for this messenger and
 * `status` is that of the read made now. Until it answers the row says
 * Checking, over what an earlier read was told too: a token may have been
 * revoked since. A read that failed, or that names no state for the bot,
 * could not check. So the row never shows a state the server did not send.
 */
export function connectionView(input: {
  channel: IAgentChannel | null;
  entry: IChannelState | undefined;
  status: StateReadStatus;
}): IConnectionView {
  const state: ConnectionStateName =
    input.status === 'success'
      ? (input.entry?.state ?? 'unchecked')
      : input.status === 'error'
        ? 'unchecked'
        : 'checking';
  return {
    state,
    wordsKey: `channel.state_${state}`,
    hintKey: state === 'stopped' ? 'channel.state_stopped_hint' : null,
    handle: botHandle(input.channel, input.entry),
  };
}

/**
 * What a row offers, in the order it is drawn.
 *
 * `canConnect` is `canConnectAgent`: connecting and replacing a token are
 * offered only where the agent's runtime named `messenger_access`. An agent
 * that has a bot and whose runtime does not name it keeps Disconnect and
 * nothing else (User Story 5.10).
 *
 * A change that waits is applied by this console itself. Restart is for one
 * this window is not applying: a restart that could not be asked for, or a
 * change saved elsewhere. Never while the agent is already starting: the
 * state is read again once it has started.
 */
export function connectionOffers(input: {
  connected: boolean;
  state: ConnectionStateName | null;
  canConnect: boolean;
  starting: boolean;
}): ConnectionAction[] {
  const offers: ConnectionAction[] = [];
  if (!input.connected && input.canConnect) offers.push('connect');
  if (input.connected && input.canConnect) offers.push('edit');
  if (input.state === 'waiting' && input.canConnect && !input.starting) offers.push('restart');
  if (input.state === 'unchecked') offers.push('recheck');
  if (input.connected) offers.push('disconnect');
  return offers;
}
