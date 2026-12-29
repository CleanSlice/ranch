import { describe, expect, test } from 'bun:test';
import { TemplatesService } from '#api/data';
import { TemplateGateway } from './template.gateway';

/** What the form shows when the create is answered with `res`; null for a success. */
async function refusal(res: unknown) {
  const real = TemplatesService.templateControllerCreate;
  TemplatesService.templateControllerCreate = (async () => res) as unknown as typeof real;
  try {
    await new TemplateGateway().create({ name: 'Docs Helper', description: '', image: 'runtime:latest' });
    return null;
  } catch (err) {
    return (err as Error).message;
  } finally {
    TemplatesService.templateControllerCreate = real;
  }
}

describe('TemplateGateway: a refused write (RANCH-117)', () => {
  test('is told in the words the API sent', async () => {
    const message = 'LLM credential llm-1 cannot chat';
    expect(await refusal({ error: { statusCode: 400, message } })).toBe(message);
  });

  test('a list of sentences reads as one text', async () => {
    const message = ['name must be a string', 'each value in needs must not be blank'];
    expect(await refusal({ error: { statusCode: 400, message } })).toBe(
      'name must be a string each value in needs must not be blank',
    );
  });

  test('without words, what failed is named', async () => {
    expect(await refusal({ error: {} })).toBe('Template create failed');
  });

  test('a success passes', async () => {
    expect(await refusal({ data: { data: { id: 'docs-helper', name: 'Docs Helper' } } })).toBe(null);
  });
});
