import { BridleGateway } from './bridle.gateway';
import type { IHubTurnChange } from '../domain/bridle.gateway';

/**
 * What a turn is doing, for whoever is not on its socket (CLEAN-285). A
 * person's list of agents is fed from `turnChanges$`: the coarse phase of
 * each of their conversations, said once when it changes.
 */
describe('BridleGateway: the phase of a turn', () => {
  const AGENT = 'agent-1';
  const noop = () => undefined;

  function hub(clientId = 'user-1') {
    const gateway = new BridleGateway();
    const said: IHubTurnChange[] = [];
    gateway.turnChanges$.subscribe((change) => said.push(change));
    gateway.registerAgent(AGENT, 'agent-socket', noop);
    gateway.registerClient(clientId, AGENT, 'tab-a', noop, false);
    const phases = () => said.map((change) => change.phase);
    const send = () => gateway.sendToAgent(clientId, AGENT, 'hello', []);
    const event = (data: Record<string, unknown>) =>
      gateway.handleAgentEvent(AGENT, { clientId, ...data } as never);
    return { gateway, said, phases, send, event, clientId };
  }

  it('says nothing for a conversation with no turn', () => {
    const { gateway, said, clientId } = hub();
    expect(said).toEqual([]);
    expect(gateway.turnOf(AGENT, clientId)).toBeNull();
    expect(gateway.hasOpenTurns()).toBe(false);
  });

  it('a message handed to the agent opens a turn: waiting', () => {
    const { gateway, said, send, clientId } = hub();
    send();
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({ agentId: AGENT, clientId, phase: 'waiting' });
    expect(typeof said[0].since).toBe('number');
    expect(gateway.turnOf(AGENT, clientId)?.phase).toBe('waiting');
    expect(gateway.hasOpenTurns()).toBe(true);
  });

  it('typing changes no phase and is not said', () => {
    const { phases, send, event } = hub();
    send();
    event({ type: 'typing' });
    expect(phases()).toEqual(['waiting']);
  });

  it('a step list is analysing, arriving text is writing, the end is null', () => {
    const { phases, send, event } = hub();
    send();
    event({ type: 'thinking', turnId: 't1', step: { id: 's1', label: 'A', state: 'active' } });
    event({ type: 'thinking', turnId: 't1', step: { id: 's1', label: 'A', state: 'done' } });
    event({ type: 'stream', messageId: 'm1', text: 'Mo' });
    event({ type: 'stream_end', messageId: 'm1', text: 'Moved.' });
    event({ type: 'thinking', turnId: 't1', done: true });
    expect(phases()).toEqual(['waiting', 'analysing', 'writing', 'analysing', null]);
  });

  it('is said once per change, never per frame of a stream', () => {
    const { phases, send, event } = hub();
    send();
    for (let i = 0; i < 20; i++) {
      event({ type: 'stream', messageId: 'm1', text: 'x'.repeat(i + 1) });
    }
    expect(phases()).toEqual(['waiting', 'writing']);
  });

  it('keeps the moment the turn began across its phases', () => {
    const { said, send, event } = hub();
    send();
    event({ type: 'thinking', turnId: 't1', step: { id: 's1', label: 'A', state: 'active' } });
    event({ type: 'stream', messageId: 'm1', text: 'Mo' });
    expect(said[1].since).toBe(said[0].since);
    expect(said[2].since).toBe(said[0].since);
  });

  it('a plain answer ends the turn', () => {
    const { phases, send, event, gateway, clientId } = hub();
    send();
    event({ type: 'message', text: 'hi', messageId: 'm1' });
    expect(phases()).toEqual(['waiting', null]);
    expect(gateway.turnOf(AGENT, clientId)).toBeNull();
    expect(gateway.hasOpenTurns()).toBe(false);
  });

  it('a reset ends the turn', () => {
    const { phases, send, gateway, clientId } = hub();
    send();
    gateway.resetConversation(AGENT, clientId);
    expect(phases()).toEqual(['waiting', null]);
  });

  it('lists the open turns of one identity and nobody else', () => {
    const { gateway, send, clientId } = hub();
    gateway.registerAgent('agent-2', 'agent-socket-2', noop);
    gateway.registerClient('user-2', 'agent-2', 'tab-x', noop, false);
    send();
    gateway.sendToAgent('user-2', 'agent-2', 'hello', []);

    expect(gateway.openTurnsOf(clientId).map((t) => t.agentId)).toEqual([AGENT]);
    expect(gateway.openTurnsOf('user-2').map((t) => t.agentId)).toEqual(['agent-2']);
    expect(gateway.openTurnsOf('user-3')).toEqual([]);
  });

  it('a conversation between two agents is nobody\'s list', () => {
    const { said, gateway } = hub();
    gateway.registerClient('peer:c1:x1', AGENT, 'peer-socket', noop, false);
    gateway.sendToAgent('peer:c1:x1', AGENT, 'question', []);
    expect(said).toEqual([]);
  });

  describe('when the person leaves', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('the turn goes on being followed, and its conversation is kept while it is open', () => {
      const { gateway, phases, send, event, clientId } = hub();
      send();
      event({ type: 'stream', messageId: 'm1', text: 'Mo' });
      gateway.unregisterClient(clientId, AGENT, 'tab-a');

      // Past the ten minutes an empty conversation is kept for, with the
      // agent still sending: frames keep the turn open.
      for (let minute = 0; minute < 12; minute++) {
        jest.advanceTimersByTime(60_000);
        event({ type: 'stream', messageId: 'm1', text: 'More' });
      }
      expect(gateway.turnOf(AGENT, clientId)?.phase).toBe('writing');

      event({ type: 'stream_end', messageId: 'm1', text: 'Done.' });
      expect(phases()[phases().length - 1]).toBeNull();
    });

    it('a step list stays open in the eyes of the list when the person leaves', () => {
      const { gateway, phases, send, event, clientId } = hub();
      send();
      event({ type: 'thinking', turnId: 't1', step: { id: 's1', label: 'A', state: 'active' } });
      gateway.unregisterClient(clientId, AGENT, 'tab-a');

      expect(gateway.turnOf(AGENT, clientId)?.phase).toBe('analysing');
      expect(phases()).toEqual(['waiting', 'analysing']);
    });

    it('a turn that goes silent is closed by whoever asks, and said as silent', () => {
      const { gateway, said, send, clientId } = hub();
      send();
      jest.advanceTimersByTime(76_000);

      expect(gateway.turnOf(AGENT, clientId)).toBeNull();
      expect(gateway.expireSilentTurns()).toEqual([{ agentId: AGENT, clientId }]);
      expect(said[said.length - 1]).toMatchObject({ phase: null, silent: true });
      expect(gateway.hasOpenTurns()).toBe(false);
      // Asking again says nothing more.
      expect(gateway.expireSilentTurns()).toEqual([]);
    });
  });
});
