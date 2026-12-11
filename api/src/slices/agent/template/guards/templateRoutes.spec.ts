import {
  appRoutes,
  type IRouteRow,
} from '#/user/auth/guards/__fixtures__/routeTable';
import {
  TEMPLATE_SCOPED_METADATA_KEY,
  type ITemplateScope,
} from './templateScoped.decorator';

// Loading every controller loads the cluster client; the route table needs none of it.
jest.mock('@kubernetes/client-node', () => ({
  KubeConfig: class {
    loadFromDefault() {}
    loadFromCluster() {}
    makeApiClient() {
      return {};
    }
  },
  CoreV1Api: class {},
  CustomObjectsApi: class {},
  Log: class {},
  Watch: class {},
}));

/**
 * Every route that names a template applies who sees it and who changes it
 * (RANCH-61, specs/047 research R4). A new route under /templates/:id, or a
 * new route with a template in its body, shows up here as a diff: scope it
 * with @TemplateScoped, or file it below with the reason it needs none.
 */
const FILED: Record<
  string,
  { need: ITemplateScope['need'] } | { inMethod: string }
> = {
  'GET /templates/:id': { need: 'see' },
  'PUT /templates/:id': { need: 'manage' },
  'PUT /templates/:id/audience': { need: 'manage' },
  'PUT /templates/:id/skills': { need: 'manage' },
  'PUT /templates/:id/mcps': { need: 'manage' },
  'PUT /templates/:id/tools': { need: 'manage' },
  'DELETE /templates/:id': { need: 'manage' },
  'GET /templates/:id/files': { need: 'see' },
  'GET /templates/:id/files/content': { need: 'see' },
  'PUT /templates/:id/files/content': { need: 'manage' },
  'POST /templates/:id/files/upload': { need: 'manage' },
  'GET /templates/:id/download': { need: 'see' },
  'POST /agents': { need: 'see' },
  'POST /agents/restart-by-template/:templateId': { need: 'manage' },
  // A User sees no template under RANCH-61's rule and gets them through the
  // offer instead, so a visibility scope would refuse every User (RANCH-64).
  'POST /me/agents': {
    inMethod: 'the offer (RANCH-62) for a User, visibility for an operator',
  },
  'GET /templates': {
    inMethod: 'lists TemplateVisibilityService.listFor(caller)',
  },
  'POST /templates': { inMethod: 'creates: the caller is the creator' },
  'POST /templates/install': {
    inMethod:
      'an upgrade asks refuseUpgrade (manage); a new one belongs to the caller',
  },
  'POST /templates/install/from-git': {
    inMethod:
      'an upgrade asks refuseUpgrade (manage); a new one belongs to the caller',
  },
  'POST /templates/install/preview': {
    inMethod: 'previewAsSeenBy: an id out of view reads as taken',
  },
  'POST /templates/install/from-git/preview': {
    inMethod: 'previewAsSeenBy: an id out of view reads as taken',
  },
};

const namesTemplate = (row: IRouteRow) =>
  /^\w+ \/templates(\/|$)/.test(row.route) ||
  row.route === 'POST /agents' ||
  row.route === 'POST /me/agents' ||
  row.route.includes(':templateId');

describe('every route that names a template is scoped (RANCH-61)', () => {
  const rows = appRoutes().filter(namesTemplate);
  const scopeOf = (row: IRouteRow) =>
    row.metadata<ITemplateScope>(TEMPLATE_SCOPED_METADATA_KEY);

  it('no route is missing from the table, and no line of it is stale', () => {
    expect(rows.map((r) => r.route).sort()).toEqual(Object.keys(FILED).sort());
  });

  it('a route filed with a need carries exactly that scope', () => {
    for (const row of rows) {
      const filed = FILED[row.route];
      const scope = scopeOf(row);
      if (filed && 'need' in filed) {
        expect([row.route, scope?.need]).toEqual([row.route, filed.need]);
      } else {
        expect([row.route, scope]).toEqual([row.route, undefined]);
      }
    }
  });
});
