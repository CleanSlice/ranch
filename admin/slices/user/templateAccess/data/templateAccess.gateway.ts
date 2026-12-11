import { UsersService } from '#api/data';
import { BaseGateway } from '#common/data/BaseGateway';
import { unwrapEnvelope } from '#common/data/unwrapEnvelope';
import { ITemplateAccessGateway } from '../domain/templateAccess.gateway';
import {
  TemplateAccessRefusal,
  TemplateAccessRefusalCodes,
  TemplateRemovalHasAgents,
  type ISetTemplateAccessInput,
  type ITemplateAccessData,
} from '../domain/templateAccess.types';
import { TemplateAccessMapper } from './templateAccess.mapper';

interface HeyApiResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number };
}

export class TemplateAccessGateway
  extends BaseGateway
  implements ITemplateAccessGateway
{
  private mapper = new TemplateAccessMapper();

  get(userId: string): Promise<ITemplateAccessData> {
    return this.execute(async () => {
      const res = await UsersService.getUserTemplateAccess({ path: { id: userId } });
      return this.read(res, userId, 'Reading the templates');
    });
  }

  set(userId: string, input: ISetTemplateAccessInput): Promise<ITemplateAccessData> {
    return this.execute(async () => {
      const res = await UsersService.setUserTemplateAccess({
        path: { id: userId },
        body: this.mapper.toSetDto(input),
      });
      return this.read(res, userId, 'Saving the templates');
    });
  }

  /**
   * The entity, or the API's refusal in its own words. The hey-api client
   * never throws: a refusal arrives in `res.error`.
   */
  private read(res: HeyApiResult, userId: string, action: string): ITemplateAccessData {
    const err = res.error;
    if (err !== undefined && err !== null) {
      const status = res.response?.status ?? null;
      const body = (typeof err === 'object' ? err : {}) as Record<string, unknown>;
      const code = typeof body.code === 'string' && body.code ? body.code : null;
      if (code === TemplateAccessRefusalCodes.RemovalHasAgents) {
        throw new TemplateRemovalHasAgents(this.mapper.toRemovalAgents(body.agents));
      }
      if (typeof body.message === 'string' && body.message) {
        throw new TemplateAccessRefusal(body.message, code, status);
      }
      throw new TemplateAccessRefusal(
        status ? `${action} failed: HTTP ${status}` : `${action} failed: could not reach the API.`,
        code,
        status,
      );
    }
    const entity = this.mapper.toAccess(userId, unwrapEnvelope(res.data));
    if (!entity) throw new TemplateAccessRefusal(`${action} returned no data`, null, null);
    return entity;
  }
}
