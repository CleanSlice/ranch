// What a person should know before creating an agent that cannot work yet
// (RANCH-31). Pure on purpose.
//
// The form used to let somebody create an agent with no model on an install
// with no storage, and say nothing: the agent did not answer and its files
// did not survive a restart. A notice says what is missing and leads to
// where it is set up. It never forbids: an agent can be created first and
// given a model later.

export type CreateNoticeId = 'storage' | 'model' | 'template';

export interface ICreateNotice {
  id: CreateNoticeId;
  text: string;
  linkLabel: string;
  to: string;
}

export interface ICreateNoticeFacts {
  /** Whether storage is set up; null when the setup status is not known. */
  hasStorage: boolean | null;
  /** Active models that can chat. */
  usableModels: number;
  templates: number;
  /** First-run setup is still open: its page is where the missing thing is set up. */
  setupUnfinished: boolean;
}

export function createNotices(facts: ICreateNoticeFacts): ICreateNotice[] {
  const notices: ICreateNotice[] = [];
  // Nothing is said about storage nobody asked about.
  if (facts.hasStorage === false) {
    notices.push({
      id: 'storage',
      text: 'Storage is not set up yet, so this agent’s files will not be kept between restarts.',
      linkLabel: 'Set up storage',
      to: facts.setupUnfinished ? '/rancher' : '/settings/storage',
    });
  }
  if (facts.usableModels === 0) {
    notices.push({
      id: 'model',
      text: 'No model is connected. An agent without a model will not answer.',
      linkLabel: 'Connect a model',
      to: facts.setupUnfinished ? '/rancher' : '/llms/create',
    });
  }
  if (facts.templates === 0) {
    notices.push({
      id: 'template',
      text: 'There is no template to create an agent from.',
      linkLabel: 'Open Templates',
      to: '/templates',
    });
  }
  return notices;
}
