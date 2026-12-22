import { describe, expect, test } from 'bun:test';
import {
  VIDEO_BAR,
  VIDEO_EDGE,
  VIDEO_MINI_MIN,
  clampVideoMini,
  moveVideoMini,
  parseVideoBox,
  resizeVideoMini,
  videoMiniDefault,
  videoMiniMax,
  videoModalBox,
} from './videoFrame';

const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };
const pictureHeight = (width: number) => Math.round((width * 9) / 16) + VIDEO_BAR;

describe('videoModalBox', () => {
  test('a wide screen: as tall as the screen allows, centred', () => {
    const box = videoModalBox(desktop);
    expect(box.height <= desktop.height - 64).toBe(true);
    expect(box.width <= 1120).toBe(true);
    expect(box.height).toBe(pictureHeight(box.width));
    expect(box.left).toBe(Math.round((desktop.width - box.width) / 2));
    expect(box.top).toBe(Math.round((desktop.height - box.height) / 2));
  });

  test('a very wide screen stops at 1120', () => {
    expect(videoModalBox({ width: 2560, height: 1440 }).width).toBe(1120);
  });

  test('a phone: the whole width less the edges', () => {
    const box = videoModalBox(phone);
    expect(box.width).toBe(phone.width - VIDEO_EDGE * 2);
    expect(box.left).toBe(VIDEO_EDGE);
  });

  test('a phone on its side: the height decides', () => {
    const box = videoModalBox({ width: 844, height: 390 });
    expect(box.height <= 390 - 64).toBe(true);
    expect(box.top >= 0).toBe(true);
  });
});

describe('the mini player', () => {
  test('first lands in the lower right corner, above the chat bubble', () => {
    const box = videoMiniDefault(desktop);
    expect(box.width).toBe(360);
    expect(box.left).toBe(desktop.width - 24 - 360);
    expect(box.top + box.height).toBe(desktop.height - 100);
  });

  test('is smaller on a phone', () => {
    const box = videoMiniDefault(phone);
    expect(box.width).toBe(VIDEO_MINI_MIN);
    expect(box.left + box.width).toBe(phone.width - VIDEO_EDGE);
  });

  test('cannot be dragged off the screen', () => {
    const start = videoMiniDefault(desktop);
    const far = moveVideoMini(start, 5000, 5000, desktop);
    expect(far.left).toBe(desktop.width - far.width - VIDEO_EDGE);
    expect(far.top).toBe(desktop.height - far.height - VIDEO_EDGE);
    const back = moveVideoMini(start, -5000, -5000, desktop);
    expect(back.left).toBe(VIDEO_EDGE);
    expect(back.top).toBe(VIDEO_EDGE);
  });

  test('moves by what it was dragged', () => {
    const start = videoMiniDefault(desktop);
    const moved = moveVideoMini(start, -100, -50, desktop);
    expect(moved.left).toBe(start.left - 100);
    expect(moved.top).toBe(start.top - 50);
    expect(moved.width).toBe(start.width);
  });

  test('grows from its upper left corner: the lower right one stays', () => {
    const start = videoMiniDefault(desktop);
    const grown = resizeVideoMini(start, 120, desktop);
    expect(grown.width).toBe(480);
    expect(grown.height).toBe(pictureHeight(480));
    expect(grown.left + grown.width).toBe(start.left + start.width);
    expect(grown.top + grown.height).toBe(start.top + start.height);
  });

  test('keeps within its smallest and largest size', () => {
    const start = videoMiniDefault(desktop);
    expect(resizeVideoMini(start, -5000, desktop).width).toBe(VIDEO_MINI_MIN);
    expect(resizeVideoMini(start, 5000, desktop).width).toBe(720);
    expect(videoMiniMax(phone)).toBe(phone.width - VIDEO_EDGE * 2);
    expect(resizeVideoMini(videoMiniDefault(phone), 5000, phone).width).toBe(phone.width - VIDEO_EDGE * 2);
  });

  test('a box kept from a larger screen is brought back in', () => {
    const kept = { left: 2000, top: 1200, width: 700, height: pictureHeight(700) };
    const box = clampVideoMini(kept, phone);
    expect(box.width).toBe(phone.width - VIDEO_EDGE * 2);
    expect(box.left).toBe(VIDEO_EDGE);
    expect(box.top + box.height).toBe(phone.height - VIDEO_EDGE);
  });
});

describe('parseVideoBox', () => {
  test('reads a box back', () => {
    expect(parseVideoBox('{"left":10,"top":20,"width":300,"height":209}')).toEqual({
      left: 10,
      top: 20,
      width: 300,
      height: 209,
    });
  });

  test('anything else is no box', () => {
    expect(parseVideoBox(null)).toBe(null);
    expect(parseVideoBox('')).toBe(null);
    expect(parseVideoBox('not json')).toBe(null);
    expect(parseVideoBox('[1,2,3,4]')).toBe(null);
    expect(parseVideoBox('{"left":"10","top":20,"width":300,"height":209}')).toBe(null);
    expect(parseVideoBox('{"left":10,"top":20,"width":300}')).toBe(null);
  });
});
