import { Injectable } from '@nestjs/common';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { hasAtLeastRole, UserRoleTypes } from '#/user/user/domain/user.types';

/** What a person below Admin is told when they try to connect an account. */
export const INTEGRATION_OPERATOR_ONLY =
  'Connecting an integration account is for an Owner or Admin: its ' +
  'credential is shared with every agent of the installation. Nothing was ' +
  'connected.';

/** The `code` the routes answer with beside that sentence. */
export const INTEGRATION_OPERATOR_ONLY_CODE = 'INTEGRATION_OPERATOR_ONLY';

/**
 * Whose integration rows count (RANCH-79).
 *
 * An integration account is connected by one person and then used by every
 * agent of the installation: the runtime's lookups are installation-wide and
 * name no person. So a row is only as good as the account it belongs to
 * today, and the one question is asked here, for the lookups and for the
 * doors that write rows alike:
 *
 *   the owning account is there, is not disabled, and is an Owner or Admin.
 *
 * `IntegrationAccount.userId` has no foreign key, so a row outlives a
 * deleted account; a disabled or demoted one keeps its rows too. They are
 * left where they are and passed over when read: the person may come back,
 * and nothing is lost by not looking.
 *
 * "Live" is `AgentAccessService.liveAccount`: not gone and not disabled. An
 * invited account that never signed in is live by that reading, and has
 * connected nothing.
 */
@Injectable()
export class IntegrationOwnerService {
  constructor(private readonly access: AgentAccessService) {}

  /** Whether rows of this account may be written and used today. */
  async usable(userId: string): Promise<boolean> {
    const account = await this.access.liveAccount(userId);
    return !!account && hasAtLeastRole(account.role, UserRoleTypes.Admin);
  }

  /**
   * The same question for a list of rows, each account asked once: one
   * lookup walks every row of the installation, and most belong to the
   * same few people.
   */
  async usableRows<T extends { userId: string }>(
    rows: readonly T[],
  ): Promise<T[]> {
    const answers = new Map<string, boolean>();
    const kept: T[] = [];
    for (const row of rows) {
      let answer = answers.get(row.userId);
      if (answer === undefined) {
        answer = await this.usable(row.userId);
        answers.set(row.userId, answer);
      }
      if (answer) kept.push(row);
    }
    return kept;
  }
}
