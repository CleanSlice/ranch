import type { IAgentData } from '#agent/domain';
import type { ITemplateData } from '#template/domain';

// Domain types for the Rancher bootstrap status.

/** A setting whose live value is not the one the assistant is deployed from. */
export interface IAssistantSettingDrift {
  group: string;
  name: string;
  /** 'changed' | 'added' | 'removed' — never the values. */
  change: string;
  changedByName: string | null;
  changedAt: string;
  /** Names this exact state; sent back with the apply. Holds no value. */
  version: string;
}

/** The model the Rancher uses, or would get: what a page may print of it. */
export interface IRancherLlm {
  id: string;
  provider: string;
  model: string;
  label: string | null;
}

export interface IRancherStatus {
  hasLlm: boolean;
  hasS3: boolean;
  template: ITemplateData | null;
  /**
   * A Ranch admin agent exists. `admin` can be null while this is true: an
   * account whose access lists do not reach the agent is told it is there
   * and nothing else (CLEAN-231). Setup counts by this, not by `admin`.
   */
  hasAdmin: boolean;
  admin: IAgentData | null;
  /** The API runs from a checkout: the bundled storage can be offered (RANCH-31). */
  local: boolean;
  /** Null with no usable model, and for whoever may not manage an existing Rancher. */
  rancherLlm: IRancherLlm | null;
  /** The Rancher template exists and has its files. */
  templateSeeded: boolean;
}

/**
 * Why the Rancher was not created (RANCH-31): the API's refusal, with the
 * code the setup step reads to put the reason at the right stage. `message`
 * is the server's own text and is shown as received.
 */
export class RancherCreateError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly missing: string[] = [],
  ) {
    super(message);
    this.name = 'RancherCreateError';
  }
}
