import { RANCHER_TEMPLATE_ID } from '#/rancher/domain/rancher.types';
import type { ITemplateData } from './template.types';

/**
 * The template the Ranch assistant itself is made from. It goes by the id:
 * `assistantDependency` marks whatever the assistant is built from, which can
 * be an ordinary template.
 */
export function isAssistantOwnTemplate(t: Pick<ITemplateData, 'id'>): boolean {
  return t.id === RANCHER_TEMPLATE_ID;
}

/** Offered to Users, and not the assistant's own (RANCH-117). */
export function isOfficialTemplate(
  t: Pick<ITemplateData, 'id' | 'audience'>,
): boolean {
  return t.audience === 'users' && !isAssistantOwnTemplate(t);
}
