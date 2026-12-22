import { BadRequestException } from '@nestjs/common';
import {
  TEMPLATE_ID_MAX,
  isStoredTemplateId,
  isTemplateId,
  templateKeyPrefix,
} from './templateId';

/**
 * Two questions about a template id (RANCH-79). A new id has to be a plain
 * name. A row made before that rule keeps its files while its id is one path
 * segment: what put one template's files inside another's was a separator,
 * and nothing else an older id may hold does that. Without the second
 * question an older row could not be read or exported, so there would be no
 * way to install it again under a plain id.
 */

const PLAIN = ['docs-helper', 'Docs_Helper.v2', 'a'.repeat(TEMPLATE_ID_MAX)];

/** Refused for a new id, and still one segment. */
const OLDER = [
  'Docs Helper',
  'docs@helper',
  '.docs-helper',
  'a'.repeat(TEMPLATE_ID_MAX + 1),
];

/** Would sit inside another template's files, or names no folder at all. */
const NESTED = [
  'support/skills',
  'support\\skills',
  '../support',
  '..',
  '.',
  '',
  'support\0',
];

describe('a template id', () => {
  it.each(PLAIN)('%p is accepted for a new template', (id) => {
    expect(isTemplateId(id)).toBe(true);
    expect(isStoredTemplateId(id)).toBe(true);
  });

  it.each(OLDER)('%p is refused for a new template', (id) => {
    expect(isTemplateId(id)).toBe(false);
  });

  it.each(OLDER)('%p keeps its own files as a row made earlier', (id) => {
    expect(isStoredTemplateId(id)).toBe(true);
    expect(templateKeyPrefix(id)).toBe(`templates/${id}/`);
  });

  it.each(NESTED)('%p builds no key, new or stored', (id) => {
    expect(isTemplateId(id)).toBe(false);
    expect(isStoredTemplateId(id)).toBe(false);
    let refusal: unknown = null;
    try {
      templateKeyPrefix(id);
    } catch (e) {
      refusal = e;
    }
    expect(refusal instanceof BadRequestException).toBe(true);
  });

  it('is never something other than a string', () => {
    expect(isStoredTemplateId(null)).toBe(false);
    expect(isStoredTemplateId(7)).toBe(false);
  });
});
