import { exchangeViewOf, type IExchangeViewer } from './exchangeView';

/**
 * Who sees a question between agents (RANCH-3). The cases that matter are
 * the ones where somebody must NOT learn something.
 */
describe('exchangeViewOf', () => {
  const exchange = {
    id: 'd1',
    from: 'front',
    to: 'back' as string | null,
    clientId: 'user-1' as string | null,
    masked: false,
    status: 'open' as const,
  };

  const viewer = (over: Partial<IExchangeViewer> = {}): IExchangeViewer => ({
    clientId: 'user-1',
    seesLinks: false,
    reaches: () => true,
    manages: () => false,
    ...over,
  });

  it('shows the conversation own person the exchange, with the asked agent', async () => {
    expect(await exchangeViewOf(exchange, viewer())).toEqual({
      id: 'd1',
      from: 'front',
      to: 'back',
      status: 'open',
      own: true,
    });
  });

  it('does not name an asked agent that person does not reach', async () => {
    const view = await exchangeViewOf(
      exchange,
      viewer({ reaches: (id) => id === 'front' }),
    );
    expect(view).toEqual({ id: 'd1', from: 'front', to: null, status: 'open', own: true });
  });

  it('does not name an asked agent that serves the person without being reached', async () => {
    const view = await exchangeViewOf({ ...exchange, masked: true }, viewer());
    expect(view?.to).toBeNull();
  });

  it('has no asked agent to name when it is outside this installation', async () => {
    const view = await exchangeViewOf({ ...exchange, to: null }, viewer());
    expect(view).toEqual({ id: 'd1', from: 'front', to: null, status: 'open', own: true });
  });

  it('shows nothing to a person who shares the identity but does not reach the asking agent', async () => {
    const view = await exchangeViewOf(exchange, viewer({ reaches: () => false }));
    expect(view).toBeNull();
  });

  it('shows another person nothing, whatever they reach', async () => {
    expect(await exchangeViewOf(exchange, viewer({ clientId: 'user-2' }))).toBeNull();
  });

  it('shows a User nothing of another conversation even when they manage both agents', async () => {
    const view = await exchangeViewOf(
      exchange,
      viewer({ clientId: 'user-2', manages: () => true }),
    );
    expect(view).toBeNull();
  });

  it('shows an Admin who manages both agents the fact, and not whose conversation it is', async () => {
    const view = await exchangeViewOf(
      exchange,
      viewer({ clientId: 'admin', seesLinks: true, manages: () => true }),
    );
    expect(view).toEqual({ id: 'd1', from: 'front', to: 'back', status: 'open', own: false });
    expect(Object.keys(view ?? {}).sort()).toEqual(['from', 'id', 'own', 'status', 'to']);
  });

  it('shows an Admin nothing when they manage only one of the two', async () => {
    const view = await exchangeViewOf(
      exchange,
      viewer({ clientId: 'admin', seesLinks: true, manages: (id) => id === 'front' }),
    );
    expect(view).toBeNull();
  });

  it('shows an Admin nothing of a question to an agent outside this installation', async () => {
    const view = await exchangeViewOf(
      { ...exchange, to: null },
      viewer({ clientId: 'admin', seesLinks: true, manages: () => true }),
    );
    expect(view).toBeNull();
  });

  it('treats a question asked in nobody conversation as nobody own', async () => {
    const orphan = { ...exchange, clientId: null };
    expect(await exchangeViewOf(orphan, viewer())).toBeNull();
    const fact = await exchangeViewOf(
      orphan,
      viewer({ clientId: 'admin', seesLinks: true, manages: () => true }),
    );
    expect(fact?.own).toBe(false);
  });
});
