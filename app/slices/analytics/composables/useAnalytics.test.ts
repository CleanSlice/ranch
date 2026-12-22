import { describe, expect, test } from 'bun:test';
import {
  discardPendingEvents,
  setAnalyticsClient,
  setAnalyticsConfigured,
  trackEvent,
  type AnalyticsClient,
} from './useAnalytics';

function fakeClient() {
  const sent: string[] = [];
  const client: AnalyticsClient = {
    capture: (name) => {
      sent.push(name);
    },
    identify: () => undefined,
    reset: () => undefined,
    opt_in_capturing: () => undefined,
    opt_out_capturing: () => undefined,
  };
  return { client, sent };
}

function fresh() {
  setAnalyticsClient(null);
  discardPendingEvents();
  setAnalyticsConfigured(false);
}

describe('trackEvent', () => {
  test('off: nothing is kept and nothing is sent later', () => {
    fresh();
    trackEvent('signup_viewed');
    const { client, sent } = fakeClient();
    setAnalyticsConfigured(true);
    setAnalyticsClient(client);
    expect(sent).toEqual([]);
  });

  test('on, SDK still loading: the event waits and goes out once it is ready', () => {
    fresh();
    setAnalyticsConfigured(true);
    trackEvent('signup_viewed');
    trackEvent('signup_submitted');
    const { client, sent } = fakeClient();
    setAnalyticsClient(client);
    expect(sent).toEqual(['signup_viewed', 'signup_submitted']);
    trackEvent('signup_completed');
    expect(sent).toEqual(['signup_viewed', 'signup_submitted', 'signup_completed']);
  });

  test('the waiting list is bounded and dropped when the SDK will not come', () => {
    fresh();
    setAnalyticsConfigured(true);
    for (let i = 0; i < 50; i++) trackEvent('chat_started');
    const { client, sent } = fakeClient();
    setAnalyticsClient(client);
    expect(sent.length).toBe(20);

    setAnalyticsClient(null);
    trackEvent('chat_started');
    discardPendingEvents();
    const second = fakeClient();
    setAnalyticsClient(second.client);
    expect(second.sent).toEqual([]);
  });

  test('a throwing SDK never reaches the caller', () => {
    fresh();
    setAnalyticsConfigured(true);
    setAnalyticsClient({
      ...fakeClient().client,
      capture: () => {
        throw new Error('blocked');
      },
    });
    let threw = false;
    try {
      trackEvent('agent_pinned');
    } catch {
      threw = true;
    }
    expect(threw).toBe(false);
  });
});
