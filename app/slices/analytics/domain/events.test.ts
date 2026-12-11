import { describe, expect, test } from 'bun:test';
import { ANALYTICS_EVENTS, isCatalogueEvent, type AnalyticsEventProps } from './events';

describe('event catalogue', () => {
  test('is exactly the eight events of data-model.md', () => {
    expect([...ANALYTICS_EVENTS].sort()).toEqual(
      [
        'agent_created',
        'agent_pinned',
        'agent_shared',
        'chat_started',
        'login_completed',
        'signup_completed',
        'signup_submitted',
        'signup_viewed',
      ].sort(),
    );
  });

  test('anything else is not an event', () => {
    expect(isCatalogueEvent('chat_started')).toBe(true);
    expect(isCatalogueEvent('anything_else')).toBe(false);
    expect(isCatalogueEvent('$pageview')).toBe(false);
  });

  test('no event takes free properties', () => {
    // @ts-expect-error a property outside the catalogue does not compile
    const props: AnalyticsEventProps['chat_started'] = { text: 'hello' };
    expect(typeof props).toBe('object');
  });
});
