import type { IAgentData } from '#/agent/agent/domain';
import type { ITemplateData } from '#/agent/template/domain';
import type { IRancherLlm } from './rancherLlm';

export const RANCHER_TEMPLATE_ID = 'template-rancher';
export const RANCHER_TEMPLATE_NAME = 'Rancher';
export const RANCHER_AGENT_NAME = 'Rancher';

export const RANCHER_TEMPLATE_DEFAULTS = {
  description:
    'Special template for the Ranch admin agent (Rancher). Auto-generated and managed by the Rancher service.',
  image: 'ghcr.io/cleanslice/runtime:latest',
  defaultResources: { cpu: '500m', memory: '512Mi' },
} as const;

export interface IRancherStatus {
  hasLlm: boolean;
  hasS3: boolean;
  template: ITemplateData | null;
  admin: IAgentData | null;
  /** The API runs from a checkout, beside the bundled services (RANCH-31). */
  local: boolean;
  /** The model the Rancher uses, or would get if created now. */
  rancherLlm: IRancherLlm | null;
  /** The Rancher template exists and has its files. */
  templateSeeded: boolean;
}

/** Why the Rancher could not be created (RANCH-31). */
export type RancherSetupErrorCode = 'setup_incomplete' | 'template_seed_failed';

/** What `setup_incomplete` names as missing: the first two steps of setup. */
export type RancherSetupMissing = 'model' | 'storage';

/**
 * A refusal of `RancherService.ensureAgent`, with a reason the console can
 * show at the stage it belongs to. Nothing was created when it is thrown.
 */
export class RancherSetupError extends Error {
  constructor(
    readonly code: RancherSetupErrorCode,
    message: string,
    readonly missing: RancherSetupMissing[] = [],
  ) {
    super(message);
    this.name = 'RancherSetupError';
  }
}
