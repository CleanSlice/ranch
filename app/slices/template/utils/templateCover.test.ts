import { describe, expect, test } from 'bun:test';

import { TEMPLATE_USE_CASES, templateCover } from './templateCover';

const light = (id: string | null) => {
  const { x, y, tilt, pattern } = templateCover(id, 'documents');
  return [x, y, tilt, pattern];
};

describe('templateCover', () => {
  test('the light, the tilt and the pattern come from the id', () => {
    expect(light('docs-helper')).toEqual([425.8, 311, 2.1, 'rings']);
    expect(light('website-support')).toEqual([90, 256, -13.3, 'diagonals']);
    expect(light('web-research')).toEqual([481, 330, 3.5, 'rings']);
    expect(light('Docs Answers')).toEqual([333.8, 304, -7, 'arcs']);
  });

  test('a template without an id yet has a neutral light', () => {
    expect(light(null)).toEqual([320, 300, 0, 'rings']);
  });

  test('the same template always gets the same cover', () => {
    expect(templateCover('docs-helper', 'documents')).toEqual(templateCover('docs-helper', 'documents'));
  });

  test('another use case changes the colours and the icon, never the light', () => {
    const looks = TEMPLATE_USE_CASES.map((useCase) => templateCover('docs-helper', useCase));
    expect(new Set(looks.map((look) => look.icon)).size).toBe(TEMPLATE_USE_CASES.length);
    expect(new Set(looks.map((look) => look.main + look.second)).size).toBe(TEMPLATE_USE_CASES.length);
    expect(new Set(looks.map(({ x, y, tilt, pattern }) => [x, y, tilt, pattern].join())).size).toBe(1);
  });

  test('no use case looks like General', () => {
    expect(templateCover('docs-helper', null)).toEqual(templateCover('docs-helper', 'general'));
  });
});
