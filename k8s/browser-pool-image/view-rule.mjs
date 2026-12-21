// Which view link the proxy honours (RANCH-79, A10, interim).
//
// The image has ONE display: every browser the pool starts is drawn on it,
// and a view is that display with its keyboard and mouse. A link is signed
// by the API for one session. So the proxy lets a link in only while its
// session is the one on the display, which is the session that took it
// last:
//
//   - the API marks every link with `ord`, the moment (ms) its session took
//     the display. The proxy keeps the session with the latest mark;
//   - a link of that session is let in, any number of times;
//   - a link with a later mark for another session hands the display over:
//     the views open for other sessions are closed;
//   - a link with an earlier mark for another session is turned away;
//   - a view is closed when its link expires.
//
// A link from an API built before this rule carries no `ord`; its `iat`
// stands in, so the link issued last wins and a single session works as
// before.
//
// No dependencies and no I/O, so that the rule is checked without an image
// (scripts/browser-pool-view.test.ts in the repository root). The state is
// this process's: a restart forgets which session was current, and the
// first link presented after it is let in.

import crypto from 'node:crypto'

function b64urlDecode(s) {
  let t = s.replace(/-/g, '+').replace(/_/g, '/')
  while (t.length % 4) t += '='
  return Buffer.from(t, 'base64')
}

/**
 * The payload of a view link the API signed (HS256, scope `browser:vnc`,
 * a session, not expired), or null.
 */
export function verifyViewToken(token, secret, nowMs = Date.now()) {
  if (typeof token !== 'string' || token.length > 4096) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [headerB64, payloadB64, sigB64] = parts
  let header
  try { header = JSON.parse(b64urlDecode(headerB64).toString()) } catch { return null }
  if (header.alg !== 'HS256') return null
  const expected = crypto.createHmac('sha256', secret).update(`${headerB64}.${payloadB64}`).digest()
  const provided = b64urlDecode(sigB64)
  if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) return null
  let payload
  try { payload = JSON.parse(b64urlDecode(payloadB64).toString()) } catch { return null }
  if (payload.scope !== 'browser:vnc') return null
  if (typeof payload.sid !== 'string' || !payload.sid) return null
  if (typeof payload.exp !== 'number' || nowMs / 1000 > payload.exp) return null
  return payload
}

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v)

/** When the link's session took the display: the API's mark, else when the link was issued. */
function markOf(payload) {
  if (isNumber(payload.ord)) return payload.ord
  if (isNumber(payload.iat)) return payload.iat * 1000
  return null
}

export const NOT_ON_DISPLAY =
  'This link is for a browser session that is no longer on the display: a later one has taken it. Ask the agent for a new link.'

export function createDisplay({ setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  /** The session on the display: { sid, mark }. */
  let current = null
  /** Open views: { sid, close }. */
  const views = new Set()

  /** Whether a verified link is let in now. Lets a later session take the display. */
  function admit(payload) {
    const mark = markOf(payload)
    if (mark === null) return { ok: false, status: 401, text: 'Unauthorized — link expired or invalid. Ask the agent to mint a new one.' }
    if (!current || current.sid === payload.sid) {
      current = { sid: payload.sid, mark: Math.max(mark, current?.mark ?? mark) }
      return { ok: true }
    }
    if (mark > current.mark) {
      current = { sid: payload.sid, mark }
      for (const view of [...views]) {
        if (view.sid !== payload.sid) view.end('another session took the display')
      }
      return { ok: true }
    }
    return { ok: false, status: 409, text: NOT_ON_DISPLAY }
  }

  /**
   * Registers an open view of an admitted link. `close(why)` is called once,
   * when the display passes to another session or the link expires. Returns
   * what the caller runs when the viewer leaves on their own.
   */
  function attach(payload, close, nowMs = Date.now()) {
    const view = { sid: payload.sid, end: null }
    const timer = setTimer(() => view.end('the link expired'), Math.max(0, payload.exp * 1000 - nowMs))
    const detach = () => { views.delete(view); clearTimer(timer) }
    view.end = (why) => { if (views.has(view)) { detach(); close(why) } }
    views.add(view)
    return detach
  }

  return { admit, attach }
}
