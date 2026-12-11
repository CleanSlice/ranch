// Where a new agent will stand on the orbit, before it exists (RANCH-64,
// research R6). Pure on purpose: no Vue, no Nuxt aliases, so `bun test` runs
// it.
//
// The preview must not promise a place the map will not give (spec 049, the
// table against the prototype): so it does not have rules of its own. It
// runs the map's `orbitLayout` over the person's own agents plus the new one,
// as the map will see it the moment it is created: status `pending`, the
// template's resources, not pinned, not the admin agent.

import { orbitLayout, type IOrbitAgent, type OrbitBand, type OrbitNode } from './orbitLayout';

/** The new agent as the layout sees it. */
export interface IPreviewNewAgent extends IOrbitAgent {
  readonly preview: true;
}

export interface IPreviewPlacement<T> {
  /** The person's agents, where the map puts them once the new one is there. */
  others: OrbitNode<T>[];
  /** The new agent's place. */
  placed: { ring: number; band: OrbitBand; angle: number; x: number; y: number };
  /** Ring radii as a share of the outermost one, as `orbitLayout` gives. */
  radii: number[];
}

export function previewPlacement<T extends IOrbitAgent>(
  own: readonly T[],
  resources: { cpu?: string; memory?: string } | null | undefined,
): IPreviewPlacement<T> {
  const fresh: IPreviewNewAgent = {
    preview: true,
    status: 'pending',
    isAdmin: false,
    pinned: false,
    resources: resources ?? null,
  };
  const layout = orbitLayout<T | IPreviewNewAgent>([...own, fresh]);
  const others: OrbitNode<T>[] = [];
  let placed: IPreviewPlacement<T>['placed'] | null = null;
  for (let i = 0; i < layout.nodes.length; i++) {
    const node = layout.nodes[i] as OrbitNode<T | IPreviewNewAgent>;
    if (node.agent === fresh) {
      placed = { ring: node.ring, band: node.band, angle: node.angle, x: node.x, y: node.y };
    } else {
      others.push(node as OrbitNode<T>);
    }
  }
  // `orbitLayout` places every agent it is given; the fallback is only for
  // the type checker.
  return {
    others,
    placed: placed ?? { ring: 0, band: 'light', angle: -Math.PI / 2, x: 0, y: -1 },
    radii: layout.radii,
  };
}
