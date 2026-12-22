import {
  DEFAULT_VISITOR_MESSAGES_PER_DAY,
  VisitorLog,
  visitorCapFrom,
  visitorKeyOf,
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

describe('visitorKeyOf — one visitor, however their address is spelled', () => {
  it('reads an IPv4 address carried as IPv6 as IPv4', () => {
    expect(visitorKeyOf('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(visitorKeyOf('1.2.3.4')).toBe('1.2.3.4');
  });

  it('counts an IPv6 address by its /64, whatever the rest and the spelling', () => {
    const a = visitorKeyOf('2001:db8:1:2:aaaa::1');
    expect(visitorKeyOf('2001:0DB8:0001:0002:ffff:ffff:ffff:ffff')).toBe(a);
    expect(visitorKeyOf('2001:db8:1:2::')).toBe(a);
    expect(visitorKeyOf('2001:db8:1:3::1')).not.toBe(a);
  });

  it('keeps two addresses of one /64 in one day in the log', () => {
    const log = new VisitorLog();
    log.record('a', '2001:db8:1:2::1', 0);
    expect(log.decide('a', '2001:db8:1:2::9', 1, 10).admitted).toBe(false);
    log.record('a', '::ffff:5.6.7.8', 0);
    expect(log.decide('a', '5.6.7.8', 1, 10).admitted).toBe(false);
  });
});
