import { Injectable } from '@nestjs/common';
import { IUserGateway } from '#/user/user/domain/user.gateway';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { ICallerParty } from '#/user/auth/domain/auth.types';
import { isAssistantOwnTemplate, isOfficialTemplate } from './officialTemplate';
import { ITemplateGateway } from './template.gateway';
import type { ITemplateData } from './template.types';
import {
  canManageTemplate,
  canSeeTemplate,
  isTemplateCreator,
} from './templateVisibility';

export type TemplateNeedTypes = 'see' | 'manage';

/** The creator as a reader is told: null when none is recorded. */
export interface ITemplateCreator {
  id: string;
  /** Null for an account that has since been removed. */
  name: string | null;
  email: string | null;
}

/** What one caller is told about a template beyond its data (RANCH-61). */
export interface ITemplateCallerFacts {
  createdBy: ITemplateCreator | null;
  createdByMe: boolean;
  /**
   * The creator holds the Owner role (RANCH-61): the installation's own
   * template, which carries no creator mark for anybody.
   */
  createdByOwner: boolean;
  canManage: boolean;
  /** Offered to Users, and not the Ranch assistant's own (RANCH-117). */
  official: boolean;
  assistantOwn: boolean;
}

/** A template as one caller sees it. */
export type ITemplateView<T extends ITemplateData = ITemplateData> = T &
  ITemplateCallerFacts;

export type TemplateFindResult =
  | { ok: true; template: ITemplateData }
  | { ok: false; reason: 'not_found' }
  | {
      ok: false;
      reason: 'not_yours';
      template: ITemplateData;
      creatorName: string | null;
    };

/** The 403 code of a template the caller sees but may not change. */
export const TEMPLATE_NOT_YOURS = 'TEMPLATE_NOT_YOURS';

export function notYoursMessage(creatorName: string | null): string {
  return creatorName
    ? `This template belongs to ${creatorName}; only they or the Owner can change it.`
    : 'Only the Owner can change this template.';
}

/**
 * The template visibility rule applied to stored templates (RANCH-61). The
 * guard, the controller and every assistant tool ask here, so a template
 * outside a caller's view answers exactly as one that does not exist.
 */
@Injectable()
export class TemplateVisibilityService {
  constructor(
    private readonly templates: ITemplateGateway,
    private readonly users: IUserGateway,
  ) {}

  async listFor(
    caller: ICallerParty | null | undefined,
  ): Promise<ITemplateData[]> {
    const all = await this.templates.findAll();
    return all.filter((t) => canSeeTemplate(caller, t));
  }

  async find(
    caller: ICallerParty | null | undefined,
    id: string,
    need: TemplateNeedTypes,
  ): Promise<TemplateFindResult> {
    const template = id ? await this.templates.findById(id) : null;
    if (!template || !canSeeTemplate(caller, template)) {
      return { ok: false, reason: 'not_found' };
    }
    if (need === 'manage' && !canManageTemplate(caller, template)) {
      return {
        ok: false,
        reason: 'not_yours',
        template,
        creatorName: await this.creatorName(template.createdById),
      };
    }
    return { ok: true, template };
  }

  /** Each template with who made it and what the caller may do with it. */
  async present<T extends ITemplateData>(
    caller: ICallerParty | null | undefined,
    templates: T[],
  ): Promise<ITemplateView<T>[]> {
    // Names are for operators: a reader who is not one gets ids only.
    const names = isOperator(caller);
    const ids = [
      ...new Set(
        templates.map((t) => t.createdById).filter((v): v is string => !!v),
      ),
    ];
    const creators = new Map<string, ITemplateCreator>();
    const owners = new Set<string>();
    await Promise.all(
      ids.map(async (id) => {
        const user = await this.users.findById(id).catch(() => null);
        if (user?.role === UserRoleTypes.Owner) owners.add(id);
        creators.set(id, {
          id,
          name: names ? (user?.name ?? null) : null,
          email: names ? (user?.email ?? null) : null,
        });
      }),
    );
    return templates.map((t) => ({
      ...t,
      createdBy: t.createdById ? (creators.get(t.createdById) ?? null) : null,
      createdByMe: isTemplateCreator(caller, t),
      createdByOwner: !!t.createdById && owners.has(t.createdById),
      canManage: canManageTemplate(caller, t),
      official: isOfficialTemplate(t),
      assistantOwn: isAssistantOwnTemplate(t),
    }));
  }

  async presentOne<T extends ITemplateData>(
    caller: ICallerParty | null | undefined,
    template: T,
  ): Promise<ITemplateView<T>> {
    return (await this.present(caller, [template]))[0];
  }

  private async creatorName(id: string | null): Promise<string | null> {
    if (!id) return null;
    const user = await this.users.findById(id).catch(() => null);
    return user?.name?.trim() || user?.email?.trim() || null;
  }
}

function isOperator(caller: ICallerParty | null | undefined): boolean {
  if (!caller || caller.kind !== 'person') return true;
  return (
    caller.role === UserRoleTypes.Owner || caller.role === UserRoleTypes.Admin
  );
}
