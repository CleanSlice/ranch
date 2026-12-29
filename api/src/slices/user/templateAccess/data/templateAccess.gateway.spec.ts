import type { PrismaService } from '#/setup/prisma/prisma.service';
import { RANCHER_TEMPLATE_ID } from '#/rancher/domain/rancher.types';
import { TemplateAccessGateway } from './templateAccess.gateway';

type Row = { userId: string; templateId: string; list: string };

/** The table as `groupBy` answers it, with the one filter the count uses. */
function gatewayOver(rows: Row[]) {
  const groupBy = ({
    where,
  }: {
    where?: { templateId?: { not?: string } };
  }) => {
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      if (r.templateId === where?.templateId?.not) continue;
      const key = `${r.userId} ${r.list}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    return Promise.resolve(
      [...groups.values()].map((group) => ({
        userId: group[0].userId,
        list: group[0].list,
        _count: { _all: group.length },
      })),
    );
  };
  return new TemplateAccessGateway({
    userTemplateEntry: { groupBy },
  } as unknown as PrismaService);
}

describe('TemplateAccessGateway.countsByUser', () => {
  it('leaves out the exception about the assistant’s own template, as the profile does (RANCH-117)', async () => {
    const counts = await gatewayOver([
      { userId: 'anna', templateId: RANCHER_TEMPLATE_ID, list: 'added' },
      { userId: 'boris', templateId: RANCHER_TEMPLATE_ID, list: 'added' },
      { userId: 'boris', templateId: 't-admins', list: 'added' },
      { userId: 'boris', templateId: 't-users', list: 'removed' },
    ]).countsByUser();

    expect([...counts]).toEqual([['boris', { added: 1, removed: 1 }]]);
  });
});
