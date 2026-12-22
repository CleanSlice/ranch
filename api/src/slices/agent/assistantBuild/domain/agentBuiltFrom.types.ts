import type { IAgentData } from '#/agent/agent/domain/agent.types';

/**
 * What an agent is built from, as the Owner is shown it before the agent
 * becomes the Ranch assistant (RANCH-79). Names and addresses, never a
 * stored secret: a credential is a yes or a no, a secret is its name.
 */
export interface IAgentBuiltFrom {
  /** Null for an agent that is not created yet. */
  agentId: string | null;
  name: string;
  /** Whether this agent is the Ranch assistant at the moment of the read. */
  isAssistant: boolean;
  /**
   * One string for everything below and for more than is listed: the
   * contents of the skills, the files of the template, the files the agent
   * keeps. A promotion carries it back; any other build gives another.
   */
  fingerprint: string;
  template: IBuiltFromTemplate;
  skills: IBuiltFromSkill[];
  toolServers: IBuiltFromToolServer[];
  /** Null when the agent names no model credential. */
  model: IBuiltFromModel | null;
  knowledge: IBuiltFromKnowledge[];
  /** The names of the agent's secrets. */
  secrets: string[];
  channels: IBuiltFromChannel[];
  workspace: IBuiltFromWorkspace;
}

export interface IBuiltFromTemplate {
  id: string;
  /** Null when the template is gone: the agent cannot start without it. */
  name: string | null;
  image: string | null;
  version: string | null;
  /** How many files the template copies into the agent at each restart. */
  files: number;
}

export interface IBuiltFromSkill {
  id: string;
  name: string;
  title: string;
}

export interface IBuiltFromToolServer {
  id: string;
  name: string;
  url: string;
  transport: string;
  authType: string;
  /** Whether a credential is stored for it. Never the credential. */
  hasCredential: boolean;
  enabled: boolean;
  builtIn: boolean;
}

export interface IBuiltFromModel {
  id: string;
  /** Null for each of these when the credential is gone. */
  label: string | null;
  provider: string | null;
  model: string | null;
}

export interface IBuiltFromKnowledge {
  id: string;
  name: string;
}

export interface IBuiltFromChannel {
  type: string;
  /** The bot's name, when the channel has one. */
  name: string | null;
}

export interface IBuiltFromWorkspace {
  /**
   * Files a restart keeps as they are: the agent's own identity files, the
   * skills that are not its template's, and what its template does not
   * bring. The first `KEPT_FILES_SHOWN` by path; `keptTotal` counts all.
   */
  kept: { path: string; size: number }[];
  keptTotal: number;
  /**
   * Files in the folders the runtime writes to (`data`, `memory`,
   * `sessions`, `workspace`) that somebody wrote through Ranch instead: the
   * console, a tool or an import. The agent reads them as its own. Part of
   * the fingerprint, by path and content. The first `KEPT_FILES_SHOWN`.
   */
  written: { path: string; size: number }[];
  writtenTotal: number;
  /**
   * What the runtime writes while it works (memory, conversations, usage),
   * counted by folder. What the pod itself wrote there comes along and is
   * not part of the fingerprint: a running agent changes it by itself.
   */
  state: { folder: string; files: number }[];
}

/** What a promotion, a demotion or a creation as the assistant answers. */
export interface IAssistantChange {
  agent: IAgentData;
  /** The agent that was the assistant before, when it is another one. */
  previousId: string | null;
  /** What is left to do when a restart did not start; null when all ran. */
  notice: string | null;
}
