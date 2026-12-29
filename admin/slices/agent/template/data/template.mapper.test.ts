import { describe, expect, test } from 'bun:test';
import { TemplateMapper } from './template.mapper';

const mapper = new TemplateMapper();

const texts = (raw: Record<string, unknown>) => {
  const t = mapper.toEntity({ id: 'docs-helper', ...raw });
  return t && {
    useCase: t.useCase,
    longDescription: t.longDescription,
    needs: t.needs,
    official: t.official,
    assistantOwn: t.assistantOwn,
  };
};

describe('TemplateMapper: the texts of the card (RANCH-117)', () => {
  test('a full record', () => {
    const full = {
      useCase: 'documents',
      longDescription: 'Reads the manuals.\n\nAnswers with the page.',
      needs: ['A knowledge base with the manuals'],
      official: true,
      assistantOwn: true,
    };
    expect(texts(full)).toEqual(full);
  });

  test('a record without the fields has nothing to show', () => {
    expect(texts({})).toEqual({
      useCase: null,
      longDescription: '',
      needs: [],
      official: false,
      assistantOwn: false,
    });
  });

  test('a use case this console does not know reads as not set', () => {
    expect(texts({ useCase: 'astrology' })?.useCase).toBe(null);
  });

  test('a cleared field is sent, not left out', () => {
    const cleared = { useCase: null, longDescription: '', needs: [] };
    const { useCase, longDescription, needs } = mapper.toUpdateDto(cleared);
    expect({ useCase, longDescription, needs }).toEqual(cleared);

    const created = mapper.toCreateDto({ name: 'Docs Helper', description: '', image: 'runtime', ...cleared });
    expect(created.useCase).toBe(null);
    expect(created.longDescription).toBe('');
    expect(created.needs).toEqual([]);
  });

  test('a field the caller does not name stays as it is', () => {
    expect(JSON.stringify(mapper.toUpdateDto({ name: 'Docs Helper' }))).toBe('{"name":"Docs Helper"}');
  });
});
