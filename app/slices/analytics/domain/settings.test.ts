import { describe, expect, test } from 'bun:test';
import { readAnalyticsSettings } from './settings';

const KEY = 'phc_example_ingest_key';
const HOST = 'https://analytics.example.com';

describe('readAnalyticsSettings', () => {
  test('both empty is off', () => {
    expect(readAnalyticsSettings({ analyticsHost: '', analyticsKey: '' }).enabled).toBe(false);
    expect(readAnalyticsSettings({}).enabled).toBe(false);
  });

  test('one of the two is not enough', () => {
    expect(readAnalyticsSettings({ analyticsHost: HOST }).enabled).toBe(false);
    expect(readAnalyticsSettings({ analyticsKey: KEY }).enabled).toBe(false);
  });

  test('both valid is on, trailing slash dropped', () => {
    expect(readAnalyticsSettings({ analyticsHost: `${HOST}/`, analyticsKey: ` ${KEY} ` })).toEqual({
      enabled: true,
      host: HOST,
      key: KEY,
    });
  });

  test('a host that is not an https address is off', () => {
    for (const host of ['analytics.example.com', 'ftp://analytics.example.com', 'http://analytics.example.com', 'https://a b.com', 'https://']) {
      expect(readAnalyticsSettings({ analyticsHost: host, analyticsKey: KEY }).enabled).toBe(false);
    }
  });

  test('plain http is allowed for a local collector only', () => {
    expect(readAnalyticsSettings({ analyticsHost: 'http://localhost:8010', analyticsKey: KEY }).enabled).toBe(true);
    expect(readAnalyticsSettings({ analyticsHost: 'http://127.0.0.1:8010', analyticsKey: KEY }).enabled).toBe(true);
  });

  test('a key that is not an ingest key is off', () => {
    expect(readAnalyticsSettings({ analyticsHost: HOST, analyticsKey: 'phx_personal' }).enabled).toBe(false);
    expect(readAnalyticsSettings({ analyticsHost: HOST, analyticsKey: 'phc_' }).enabled).toBe(false);
  });

  test('values that are not strings are off', () => {
    expect(readAnalyticsSettings({ analyticsHost: 1, analyticsKey: KEY }).enabled).toBe(false);
    expect(readAnalyticsSettings({ analyticsHost: HOST, analyticsKey: undefined }).enabled).toBe(false);
  });
});
