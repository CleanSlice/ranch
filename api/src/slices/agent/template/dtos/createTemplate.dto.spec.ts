import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { templateTextShapes } from '../domain/templateTexts';
import { CreateTemplateDto } from './createTemplate.dto';
import { UpdateTemplateDto } from './updateTemplate.dto';

/** The texts of a template as the routes take them (RANCH-117). */
const problemsOf = async (cls: new () => object, body: object) =>
  (await validate(plainToInstance(cls, body))).map((e) => e.property);

const base = { name: 'Docs Helper', description: 'Answers.', image: 'img' };

describe('template texts in the create and update bodies', () => {
  it('are optional, and pass at their limits', async () => {
    expect(await problemsOf(CreateTemplateDto, base)).toEqual([]);
    expect(
      await problemsOf(CreateTemplateDto, {
        ...base,
        useCase: 'documents',
        longDescription: 'a\n'.repeat(1000),
        needs: Array(6).fill('n'.repeat(200)),
      }),
    ).toEqual([]);
  });

  it.each([
    ['an unknown use case', { useCase: 'sales' }],
    ['2001 characters', { longDescription: 'a'.repeat(2001) }],
    ['a description that is not text', { longDescription: 1 }],
    ['7 needs', { needs: Array(7).fill('A calendar.') }],
    ['a need of 201 characters', { needs: ['n'.repeat(201)] }],
    ['a blank need', { needs: ['  '] }],
    ['needs that are not a list', { needs: 'A calendar.' }],
  ])('refuse %s, created or updated', async (_what, body) => {
    expect(await problemsOf(CreateTemplateDto, { ...base, ...body })).toEqual(
      Object.keys(body),
    );
    expect(await problemsOf(UpdateTemplateDto, body)).toEqual(
      Object.keys(body),
    );
  });

  const emoji = '\u{1F600}';
  it.each([
    ['longDescription', emoji.repeat(1000), `${emoji.repeat(999)}aaa`],
    ['needs', [emoji.repeat(100)], [`${emoji.repeat(99)}aaa`]],
    ['exampleQuestions', [emoji.repeat(100)], [`${emoji.repeat(99)}aaa`]],
  ] as const)(
    'hold %s to the limit the tools and a file have, an emoji counted as two',
    async (key, most, over) => {
      for (const [value, problems] of [
        [most, []],
        [over, [key]],
      ] as const) {
        expect(await problemsOf(UpdateTemplateDto, { [key]: value })).toEqual(
          problems,
        );
        expect(templateTextShapes[key].safeParse(value).success).toBe(
          problems.length === 0,
        );
      }
    },
  );

  it.each([
    ['a NUL', 'a\0b'],
    ['half of an emoji', 'a\ud83d'],
  ])('refuse %s, which the database cannot store', async (_what, text) => {
    for (const body of [
      { longDescription: text },
      { needs: [text] },
      { exampleQuestions: [text] },
    ]) {
      expect(await problemsOf(UpdateTemplateDto, body)).toEqual(
        Object.keys(body),
      );
    }
  });

  it('say what is wrong with a text', async () => {
    const [problem] = await validate(
      plainToInstance(UpdateTemplateDto, { needs: Array(7).fill('A key.') }),
    );
    expect(Object.values(problem.constraints ?? {})).toEqual([
      'needs: Array must contain at most 6 element(s)',
    ]);
  });

  it('take the values that clear them on update', async () => {
    expect(
      await problemsOf(UpdateTemplateDto, {
        description: '',
        useCase: null,
        longDescription: '',
        needs: [],
      }),
    ).toEqual([]);
  });
});
