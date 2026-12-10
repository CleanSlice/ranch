import {
  DEFAULT_VISITOR_MESSAGES_PER_DAY,
  VisitorLog,
  visitorCapFrom,
} from './visitorLimit';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

describe('visitorCapFrom', () => {
  it('reads unset and nonsense as the default, 0 as off', () => {
    expect(visitorCapFrom(undefined)).toBe(DEFAULT_VISITOR_MESSAGES_PER_DAY);
    expect(visitorCapFrom('')).toBe(DEFAULT_VISITOR_MESSAGES_PER_DAY);
    expect(visitorCapFrom('lots')).toBe(DEFAULT_VISITOR_MESSAGES_PER_DAY);
    expect(visitorCapFrom('-3')).toBe(DEFAULT_VISITOR_MESSAGES_PER_DAY);
    expect(visitorCapFrom('0')).toBeNull();
    expect(visitorCapFrom(' 12 ')).toBe(12);
  });
});

describe('VisitorLog', () => {
  it('lets a visitor send up to the cap in a day, then says when room comes back', () => {
    const log = new VisitorLog();
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i += 1) {
      expect(log.decide('a', '1.1.1.1', 3, t0 + i * HOUR).admitted).toBe(true);
      log.record('a', '1.1.1.1', t0 + i * HOUR);
    }
    const refused = log.decide('a', '1.1.1.1', 3, t0 + 3 * HOUR);
    expect(refused).toEqual({
      admitted: false,
      retryAfterMs: DAY - 3 * HOUR,
      window: 'visitor',
    });
    // The first message leaves the day: one more fits.
    expect(log.decide('a', '1.1.1.1', 3, t0 + DAY + 1).admitted).toBe(true);
  });

  it('keeps visitors and agents apart', () => {
    const log = new VisitorLog();
    log.record('a', '1.1.1.1', 0);
    expect(log.decide('a', '1.1.1.1', 1, 10).admitted).toBe(false);
    expect(log.decide('a', '2.2.2.2', 1, 10).admitted).toBe(true);
    expect(log.decide('b', '1.1.1.1', 1, 10).admitted).toBe(true);
  });

  it('admits everyone when the cap is off', () => {
    const log = new VisitorLog();
    log.record('a', '1.1.1.1', 0);
    expect(log.decide('a', '1.1.1.1', null, 10).admitted).toBe(true);
  });

  it('forgets a visitor once their day has passed', () => {
    const log = new VisitorLog();
    log.record('a', '1.1.1.1', 0);
    log.record('a', '2.2.2.2', DAY);
    log.sweep(DAY + 1);
    expect(log.size).toBe(1);
  });
});
