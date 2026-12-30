import {
  canConnectAgent,
  canManageAgent,
  canPinAgent,
} from '#agent/utils/agentAccess';

export type AgentMenuAction =
  | 'open'
  | 'pin'
  | 'unpin'
  | 'start'
  | 'stop'
  | 'restart'
  | 'identity'
  | 'connections'
  | 'delete';

/**
 * What the menu of an agent on the orbit offers this viewer (RANCH-69), in
 * the order it is shown. The same rules as the agent's sheet: the pin is the
 * viewer's own (`canPinAgent`); start, stop and restart are for whoever may
 * manage it (`canManageAgent`: an operator, or the User who created it), and
 * so are its Personality and delete, except on the Ranch assistant, which is
 * never edited or deleted from here. A stopped or failed agent is started; anything else is stopped and
 * may be restarted, as the sheet's controls do. Its Connections (RANCH-126)
 * come after its Personality, where connecting is offered (`canConnectAgent`).
 */
export function agentMenuItems(
  viewerRole: string | null | undefined,
  agent: {
    isAdmin: boolean;
    createdByMe?: boolean;
    pinned?: boolean;
    status: string;
    runtimeCapabilities?: readonly string[];
  },
): AgentMenuAction[] {
  const items: AgentMenuAction[] = ['open'];
  if (canPinAgent(agent)) items.push(agent.pinned ? 'unpin' : 'pin');
  if (!canManageAgent(viewerRole, agent)) return items;
  if (['stopped', 'failed'].includes(agent.status)) items.push('start');
  else items.push('stop', 'restart');
  // Its Personality (RANCH-71) and delete: never on the Ranch assistant.
  if (!agent.isAdmin) {
    items.push('identity');
    if (canConnectAgent(viewerRole, agent)) items.push('connections');
    items.push('delete');
  }
  return items;
}
