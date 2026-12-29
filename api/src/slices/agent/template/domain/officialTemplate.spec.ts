import { RANCHER_TEMPLATE_ID } from '#/rancher/domain/rancher.types';
import { isAssistantOwnTemplate, isOfficialTemplate } from './officialTemplate';
import { TEMPLATE_AUDIENCES } from './template.types';

/**
 * "Official" is computed in one place (RANCH-117): offered to Users, and
 * never the template of the Ranch assistant itself.
 */
const TEMPLATES = ['docs-helper', RANCHER_TEMPLATE_ID];

describe('isOfficialTemplate', () => {
  it('is true in one cell of six: an ordinary template offered to Users', () => {
    const official = TEMPLATES.flatMap((id) =>
      TEMPLATE_AUDIENCES.map((audience) => ({ id, audience })),
    ).filter(isOfficialTemplate);
    expect(official).toEqual([{ id: 'docs-helper', audience: 'users' }]);
  });
});

describe('isAssistantOwnTemplate', () => {
  it('goes by the id, whatever the audience', () => {
    for (const audience of TEMPLATE_AUDIENCES) {
      const own = { id: RANCHER_TEMPLATE_ID, audience };
      expect(isAssistantOwnTemplate(own)).toBe(true);
    }
  });

  it('is false for an ordinary template, one the assistant is built from too', () => {
    const builtFrom = { id: 'docs-helper', assistantDependency: true };
    expect(isAssistantOwnTemplate(builtFrom)).toBe(false);
  });
});
