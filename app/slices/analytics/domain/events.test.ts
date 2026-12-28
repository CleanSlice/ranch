import { describe, expect, test } from 'bun:test';
import { ANALYTICS_EVENTS, isCatalogueEvent, type AnalyticsEventProps } from './events';

describe('event catalogue', () => {
  test('is exactly the eight events of data-model.md, the five of RANCH-89 and the three of RANCH-112', () => {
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
        'github_clicked',
        'video_opened',
        'video_finished',
        'demo_question_sent',
        'install_prompt_copied',
        'notifications_enabled',
        'notifications_blocked',
        'notification_opened',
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

  test('an opened notification carries only its reason', () => {
    const ok: AnalyticsEventProps['notification_opened'] = { reason: 'replied' };
    // @ts-expect-error a reason outside the union does not compile
    const bad: AnalyticsEventProps['notification_opened'] = { reason: 'Front Desk replied' };
    expect(ok.reason).toBe('replied');
    expect(typeof bad).toBe('object');
  });

  test('a GitHub click carries only its place', () => {
    const ok: AnalyticsEventProps['github_clicked'] = { place: 'closing' };
    // @ts-expect-error a place outside the union does not compile
    const bad: AnalyticsEventProps['github_clicked'] = { place: 'anywhere' };
    expect(ok.place).toBe('closing');
    expect(typeof bad).toBe('object');
  });

  test('a copied prompt carries only its place', () => {
    const ok: AnalyticsEventProps['install_prompt_copied'] = { place: 'closing' };
    // @ts-expect-error a place outside the union does not compile
    const bad: AnalyticsEventProps['install_prompt_copied'] = { place: 'anywhere' };
    expect(ok.place).toBe('closing');
    expect(typeof bad).toBe('object');
  });
});
