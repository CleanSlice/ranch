import { isTemplateUseCase, TEMPLATE_USE_CASES } from './template.types';
import { templateTextShapes } from './templateTexts';

/**
 * The texts people read when they choose a template (RANCH-117): one set of
 * limits for the assistant's tools and for a template file.
 */
const accepts = (key: keyof typeof templateTextShapes, value: unknown) =>
  templateTextShapes[key].safeParse(value).success;

describe('template use cases', () => {
  it('are these ten, in this order', () => {
    expect(TEMPLATE_USE_CASES).toEqual([
      'support',
      'research',
      'documents',
      'data',
      'marketing',
      'commerce',
      'website',
      'development',
      'testing',
      'general',
    ]);
  });

  it('are told from anything else', () => {
    expect(TEMPLATE_USE_CASES.every(isTemplateUseCase)).toBe(true);
    for (const other of ['sales', '', null, 1]) {
      expect(isTemplateUseCase(other)).toBe(false);
    }
  });
});

describe('templateTextShapes', () => {
  it.each([
    ...TEMPLATE_USE_CASES.map((v) => ['useCase', v] as const),
    ['longDescription', 'a\n'.repeat(1000)],
    ['needs', Array(6).fill('n'.repeat(200))],
    ['exampleQuestions', Array(4).fill('q'.repeat(200))],
  ] as const)('accepts %s at its limit', (key, value) => {
    expect(accepts(key, value)).toBe(true);
  });

  it.each([
    ['useCase', null],
    ['longDescription', ''],
    ['needs', []],
    ['exampleQuestions', []],
  ] as const)('accepts the value that clears %s', (key, value) => {
    expect(accepts(key, value)).toBe(true);
  });

  it.each([
    ['an unknown use case', 'useCase', 'sales'],
    ['2001 characters', 'longDescription', 'a'.repeat(2001)],
    ['7 needs', 'needs', Array(7).fill('A calendar.')],
    ['a need of 201 characters', 'needs', ['n'.repeat(201)]],
    ['a blank need', 'needs', ['  ']],
    ['5 questions', 'exampleQuestions', Array(5).fill('Where is it?')],
    ['a blank question', 'exampleQuestions', ['  ']],
  ] as const)('refuses %s', (_what, key, value) => {
    expect(accepts(key, value)).toBe(false);
  });
});
