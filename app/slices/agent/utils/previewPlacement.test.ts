import { describe, expect, test } from 'bun:test';
import { orbitLayout } from './orbitLayout';
import { previewPlacement } from './previewPlacement';

const near = (a: number | undefined, b: number) => Math.abs((a ?? NaN) - b) < 1e-9;

const SMALL = { cpu: '500m', memory: '1Gi' };
const BIG = { cpu: '2', memory: '4Gi' };

const agent = (
  name: string,
  status = 'running',
  resources: { cpu: string; memory: string } = SMALL,
) => ({ name, status, isAdmin: false, resources });

describe('previewPlacement', () => {
  test('alone: the only ring, at twelve o’clock', () => {
    const p = previewPlacement([], SMALL);
    expect(p.others).toEqual([]);
    expect(p.radii).toEqual([1]);
    expect(p.placed.ring).toBe(0);
    expect(near(p.placed.angle, -Math.PI / 2)).toBe(true);
    expect(near(p.placed.x, 0)).toBe(true);
    expect(near(p.placed.y, -1)).toBe(true);
  });

  test('a heavier template goes inside the person’s lighter agents', () => {
    const p = previewPlacement([agent('a'), agent('b')], BIG);
    expect(p.placed.band).toBe('heavy');
    expect(p.placed.ring).toBe(0);
    expect(p.others.map((n) => n.ring)).toEqual([1, 1]);
    expect(p.radii).toEqual([0.54, 1]);
  });

  test('a lighter template goes outside the heavier ones', () => {
    const p = previewPlacement([agent('a', 'running', BIG)], SMALL);
    expect(p.placed.band).toBe('light');
    expect(p.placed.ring).toBe(1);
  });

  test('agents with no pod stay outside: the new one is active', () => {
    const p = previewPlacement([agent('a', 'stopped'), agent('b', 'failed')], SMALL);
    expect(p.placed.ring).toBe(0);
    expect(p.others.every((n) => n.band === 'idle' && n.ring === 1)).toBe(true);
  });

  test('the same size shares the ring and comes after the agents already there', () => {
    const p = previewPlacement([agent('a')], SMALL);
    expect(p.placed.ring).toBe(0);
    expect(p.others[0]?.ring).toBe(0);
    expect(near(p.others[0]?.angle, -Math.PI / 2)).toBe(true);
    expect(near(p.placed.angle, Math.PI / 2)).toBe(true);
  });

  test('the place is the one the map gives once the agent exists', () => {
    const own = [agent('a'), agent('b', 'running', BIG), agent('c', 'stopped'), agent('d')];
    const p = previewPlacement(own, SMALL);
    const created = { ...agent('new', 'pending', SMALL) };
    const map = orbitLayout([...own, created]);
    const node = map.nodes.find((n) => n.agent === created);
    expect(node?.ring).toBe(p.placed.ring);
    expect(near(node?.angle, p.placed.angle)).toBe(true);
    expect(map.radii).toEqual(p.radii);
    expect(p.others.length).toBe(own.length);
  });

  test('no resources reads as the lightest', () => {
    const p = previewPlacement([agent('a', 'running', BIG)], null);
    expect(p.placed.band).toBe('light');
  });
});
