import { describe, expect, test } from 'bun:test';
import {
  DOCK_START,
  DOCK_TRAVEL,
  dockFrame,
  dockPhase,
  dockProgress,
  unreadAfter,
} from './dockMorph';

const slot = { left: 310, top: DOCK_START, width: 820, height: 514 };
const view = { width: 1440, height: 900, bubble: 60, gap: 24 };

describe('dockProgress', () => {
  test('is 0 while the panel is below the header line', () => {
    expect(dockProgress(600, 1114, false)).toBe(0);
    expect(dockProgress(DOCK_START, DOCK_START + 514, false)).toBe(0);
  });

  test('grows with the scroll and ends after the travel', () => {
    expect(dockProgress(DOCK_START - DOCK_TRAVEL / 2, 0, false)).toBe(0.5);
    expect(dockProgress(DOCK_START - DOCK_TRAVEL, 0, false)).toBe(1);
    expect(dockProgress(-5000, -4486, false)).toBe(1);
  });

  test('has no in-between with motion reduced', () => {
    expect(dockProgress(DOCK_START - 200, DOCK_START + 314, true)).toBe(0);
    expect(dockProgress(-600, DOCK_START - 1, true)).toBe(1);
  });
});

describe('dockPhase', () => {
  test('names the three states', () => {
    expect(dockPhase(0)).toBe('docked');
    expect(dockPhase(0.4)).toBe('flying');
    expect(dockPhase(1)).toBe('bubble');
  });
});

describe('dockFrame', () => {
  test('starts as the panel in its place', () => {
    const f = dockFrame(0, slot, view);
    expect(f.x).toBe(slot.left);
    expect(f.y).toBe(DOCK_START);
    expect(f.width).toBe(slot.width);
    expect(f.height).toBe(slot.height);
    expect(f.radius).toBe(22);
    expect(f.contentOpacity).toBe(1);
    expect(f.glassOpacity).toBe(1);
    expect(f.copperOpacity).toBe(0);
    expect(f.glyphOpacity).toBe(0);
    expect(f.avatarX).toBe(20);
    expect(f.avatarY).toBe(16);
    expect(f.avatarScale).toBe(1);
  });

  test('ends as a circle in the lower right corner', () => {
    const f = dockFrame(1, slot, view);
    expect(f.x).toBe(view.width - view.gap - view.bubble);
    expect(f.y).toBe(view.height - view.gap - view.bubble);
    expect(f.width).toBe(view.bubble);
    expect(f.height).toBe(view.bubble);
    expect(f.radius).toBe(view.bubble / 2);
    expect(f.contentOpacity).toBe(0);
    expect(f.copperOpacity).toBe(1);
    expect(f.glyphOpacity).toBe(1);
    expect(f.beamOpacity).toBe(0);
    expect(Math.abs(f.flare) < 1e-9).toBe(true);
  });

  test('lands in the same place whatever it left', () => {
    const none = { left: 0, top: 0, width: 0, height: 0 };
    const a = dockFrame(1, slot, view);
    const b = dockFrame(1, none, view);
    expect(b.x).toBe(a.x);
    expect(b.y).toBe(a.y);
    expect(b.width).toBe(a.width);
  });

  test('flies an arc: across before down', () => {
    const f = dockFrame(0.5, slot, view);
    const start = dockFrame(0, slot, view);
    const end = dockFrame(1, slot, view);
    const centre = (g: typeof f) => ({ x: g.x + g.width / 2, y: g.y + g.height / 2 });
    const acrossDone = (centre(f).x - centre(start).x) / (centre(end).x - centre(start).x);
    const downDone = (centre(f).y - centre(start).y) / (centre(end).y - centre(start).y);
    expect(acrossDone > 0.5).toBe(true);
    expect(downDone < 0.2).toBe(true);
  });

  test('never leaves the screen on the way', () => {
    const phone = { width: 390, height: 780, bubble: 56, gap: 16 };
    const narrow = { left: 16, top: DOCK_START, width: 358, height: 514 };
    for (let i = 0; i <= 20; i++) {
      const f = dockFrame(i / 20, narrow, phone);
      expect(f.x >= 8).toBe(true);
      expect(f.x + f.width <= phone.width - 8 + 1e-9).toBe(true);
      expect(f.y + f.height <= phone.height - 8 + 1e-9).toBe(true);
      expect(f.radius <= Math.min(f.width, f.height) / 2 + 1e-9).toBe(true);
    }
  });

  test('does not flare with motion reduced', () => {
    expect(dockFrame(0.5, slot, view, true).flare).toBe(0);
    expect(dockFrame(0.5, slot, view).flare > 0.5).toBe(true);
  });
});

describe('unreadAfter', () => {
  test('counts replies that came while the chat was away', () => {
    expect(unreadAfter(0, 2, 3, true)).toBe(1);
    expect(unreadAfter(1, 3, 5, true)).toBe(3);
  });

  test('counts nothing while the chat is in sight', () => {
    expect(unreadAfter(2, 3, 4, false)).toBe(0);
  });

  test('does not go down when a conversation is reset', () => {
    expect(unreadAfter(2, 5, 0, true)).toBe(2);
  });
});
