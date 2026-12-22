import { SetMetadata } from '@nestjs/common';
import type { TemplateNeedTypes } from '../domain/templateVisibility.service';

export const TEMPLATE_SCOPED_METADATA_KEY = 'templateScoped';

/**
 * Where a route names its template (RANCH-61):
 *
 *  - `'id'`, `'templateId'`: a route parameter, always there.
 *  - `'body.templateId'`: a field of the body, required by the route.
 */
export type TemplateScopeSources = 'id' | 'templateId' | 'body.templateId';

export interface ITemplateScope {
  source: TemplateScopeSources;
  /** `see` to read it or build from it, `manage` to change it. */
  need: TemplateNeedTypes;
  /** The route's own "not found", so a hidden template reads the same. */
  notFound?: string;
}

/**
 * Applies the template visibility rule (specs/047) to a route. A template the
 * caller cannot see answers the route's 404; one they see but may not change
 * answers 403 `TEMPLATE_NOT_YOURS`. `templateRoutes.spec.ts` pins that every
 * route naming a template carries this.
 */
export const TemplateScoped = (scope: ITemplateScope) =>
  SetMetadata(TEMPLATE_SCOPED_METADATA_KEY, scope);
