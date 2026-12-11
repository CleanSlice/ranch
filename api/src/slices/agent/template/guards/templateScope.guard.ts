import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PUBLIC_METADATA_KEY } from '#/user/auth/guards/public.decorator';
import { accessCallerOf } from '#/user/agentAccess/guards/agentAccess.guard';
import {
  notYoursMessage,
  TEMPLATE_NOT_YOURS,
  TemplateVisibilityService,
} from '../domain/templateVisibility.service';
import {
  TEMPLATE_SCOPED_METADATA_KEY,
  type ITemplateScope,
} from './templateScoped.decorator';

export const TEMPLATE_NOT_FOUND_MESSAGE = 'Template not found';

function templateIdOf(req: unknown, scope: ITemplateScope): unknown {
  const bag = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : {};
  const r = bag(req);
  if (scope.source === 'body.templateId') return bag(r.body).templateId;
  return bag(r.params)[scope.source];
}

/**
 * Applies the template visibility rule to routes marked `@TemplateScoped`
 * (RANCH-61). Registered as a global guard after AgentAccessGuard
 * (app.module.ts). The Owner and callers that are not a person pass; the
 * rule says so itself.
 */
@Injectable()
export class TemplateScopeGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly visibility: TemplateVisibilityService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const scope = this.reflector.getAllAndOverride<ITemplateScope | undefined>(
      TEMPLATE_SCOPED_METADATA_KEY,
      targets,
    );
    if (!scope) return true;
    if (
      this.reflector.getAllAndOverride<boolean>(PUBLIC_METADATA_KEY, targets)
    ) {
      return true;
    }
    const req = context.switchToHttp().getRequest<unknown>();
    const raw = templateIdOf(req, scope);
    // A body without the field is the handler's 400 to give.
    if (
      scope.source === 'body.templateId' &&
      (raw === undefined || raw === null)
    ) {
      return true;
    }
    const id = typeof raw === 'string' ? raw : '';
    const found = await this.visibility.find(
      accessCallerOf(req as object),
      id,
      scope.need,
    );
    if (found.ok) return true;
    if (found.reason === 'not_yours') {
      throw new ForbiddenException({
        code: TEMPLATE_NOT_YOURS,
        message: notYoursMessage(found.creatorName),
      });
    }
    throw new NotFoundException(scope.notFound ?? TEMPLATE_NOT_FOUND_MESSAGE);
  }
}
