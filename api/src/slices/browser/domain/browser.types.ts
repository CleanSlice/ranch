export enum BrowserSessionStatusTypes {
  Idle = 'idle',
  Active = 'active',
  NeedsLogin = 'needs_login',
  Expired = 'expired',
  Stuck = 'stuck',
}

export interface IBrowserSessionData {
  id: string;
  userId: string;
  accountKey: string;
  status: BrowserSessionStatusTypes;
  lastUsedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ICreateBrowserSessionData {
  userId: string;
  accountKey: string;
}

// What the runtime needs to actually connect a browser.
// `cdpUrl` carries the user-data-dir launch arg and the pool's shared
// token, so it never leaves the trust boundary of an authenticated runtime
// request: the internal route is the one door that returns it.
export interface IBrowserSessionConnection {
  session: IBrowserSessionData;
  cdpUrl: string;
  vncUrl: string | null;
}

/**
 * What a person, a console page and a model get for an open or a reset
 * (RANCH-79, A11): the session and the link to look at it. No control
 * address: whoever holds that drives every browser of the pool.
 */
export interface IBrowserSessionView {
  session: IBrowserSessionData;
  vncUrl: string | null;
}

/**
 * The connection as it may be shown. The two fields are named, never
 * "everything but the address", so a field the connection grows later stays
 * behind until somebody decides it may travel.
 */
export function viewOfConnection(
  connection: IBrowserSessionConnection,
): IBrowserSessionView {
  return { session: connection.session, vncUrl: connection.vncUrl };
}

export interface IFindBrowserSessionsFilter {
  userId: string;
  status?: BrowserSessionStatusTypes;
}
