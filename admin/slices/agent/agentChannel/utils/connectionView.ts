import type { PartRequestStatus } from '#common/utils/partState';
import type { IAgentChannel, IChannelState } from '../domain/agentChannel.types';

/**
 * What a connection's row says about its state (RANCH-126), worked out in
 * one place for the row and the dialog. The state is the server's: asked of
 * Telegram and of the agent's last start, never guessed from the list.
 */
export type ConnectionStateName = IChannelState['state'] | 'checking';
export type ConnectionAction = 'restart' | 'edit' | 'recheck';

export interface IConnectionView {
  state: ConnectionStateName;
  words: string;
  /** A line under the words, where the state needs one. */
  hint: string | null;
  action: ConnectionAction | null;
  /** The bot's username, without the at sign. */
  handle: string | null;
}

const SAID: Record<
  ConnectionStateName,
  { words: (name: string) => string; hint?: string; action?: ConnectionAction }
> = {
  checking: { words: () => 'Checking' },
  connected: { words: () => 'Connected' },
  waiting: { words: () => 'Waiting for a restart', action: 'restart' },
  stopped: {
    words: () => 'The agent is stopped',
    hint: 'It will work once the agent is started',
  },
  refused: { words: (name) => `${name} refuses this token`, action: 'edit' },
  unchecked: { words: () => 'Could not check', action: 'recheck' },
};

/**
 * The username Telegram gives now, else the one stored at the last save: a
 * name changed at the provider shows at once, without a new token.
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
  status: PartRequestStatus;
  /** The messenger's name, for the sentence that names it. */
  name: string;
}): IConnectionView {
  const state: ConnectionStateName =
    input.status === 'success'
      ? (input.entry?.state ?? 'unchecked')
      : input.status === 'error'
        ? 'unchecked'
        : 'checking';
  const said = SAID[state];
  return {
    state,
    words: said.words(input.name),
    hint: said.hint ?? null,
    action: said.action ?? null,
    handle: botHandle(input.channel, input.entry),
  };
}

/**
 * The action the row itself offers. A restart is offered only while the
 * page's banner is not up: the banner offers the same one (CLEAN-98).
 */
export function connectionAction(
  view: IConnectionView,
  restartOffered: boolean,
): ConnectionAction | null {
  return view.action === 'restart' && !restartOffered ? null : view.action;
}
