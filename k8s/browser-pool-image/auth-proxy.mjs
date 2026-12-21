// JWT-gated noVNC bridge.
//
// Two responsibilities:
//   - GET /live?id=<sid>&token=<jwt>      → verify JWT, redirect into noVNC
//   - WS  /websockify?token=<jwt>          → verify JWT, proxy to local websockify
//
// JWT contract (signed by ranch-api with HS256 / JWT_SECRET):
//   { sub: <userId>, sid: <sessionId>, scope: 'browser:vnc', ord, iat, exp }
//   `ord`: when the session took the display, ms. Absent from an older API.
//
// One display, one session (RANCH-79, A10): the pod runs a single shared Xvfb,
// so every browser of the pool is drawn on the same display and a view is that
// display. A link is let in only while its session is the one on the display;
// which session that is, when a view is closed, and what a link from an older
// API means are all in view-rule.mjs. This file is the HTTP and WebSocket
// around it. A display per session is a redesign of this image. See README.

import { createServer } from 'node:http'
import { WebSocketServer, WebSocket } from 'ws'
import { createReadStream, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { createDisplay, verifyViewToken } from './view-rule.mjs'

const PORT = parseInt(process.env.AUTH_PROXY_PORT ?? '7900', 10)
const WEBSOCKIFY_PORT = parseInt(process.env.WEBSOCKIFY_PORT ?? '6080', 10)
const NOVNC_DIR = process.env.NOVNC_DIR ?? '/usr/share/novnc'
const SECRET = process.env.JWT_SECRET

if (!SECRET) {
  console.error('[auth-proxy] JWT_SECRET is required — pool URLs cannot be verified without it')
  process.exit(1)
}

const verifyJwt = (token) => verifyViewToken(token, SECRET)
const display = createDisplay()

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm':  'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.mjs':  'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.woff': 'font/woff',
  '.woff2':'font/woff2',
}

function serveStatic(req, res, root, rel) {
  // Prevent path traversal — keep the resolved path inside `root`.
  const safe = normalize('/' + rel).replace(/^\/+/, '')
  const fp = join(root, safe)
  if (!fp.startsWith(root)) { res.writeHead(403).end(); return }
  try {
    const st = statSync(fp)
    if (!st.isFile()) { res.writeHead(404).end(); return }
    res.writeHead(200, {
      'content-type': MIME[extname(fp).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'public, max-age=3600',
    })
    createReadStream(fp).pipe(res)
  } catch {
    res.writeHead(404).end()
  }
}

const server = createServer((req, res) => {
  let url
  try { url = new URL(req.url, 'http://x') } catch { res.writeHead(400).end(); return }
  const path = url.pathname

  if (path === '/live') {
    const token = url.searchParams.get('token')
    const sid = url.searchParams.get('id')
    const payload = token && verifyJwt(token)
    // `id` is required and must be the link's own session: a link is for
    // the session it names.
    if (!payload || payload.sid !== sid) {
      res.writeHead(401, { 'content-type': 'text/plain' })
      return res.end('Unauthorized — link expired or invalid. Ask the agent to mint a new one.')
    }
    const admitted = display.admit(payload)
    if (!admitted.ok) {
      res.writeHead(admitted.status, { 'content-type': 'text/plain' })
      return res.end(admitted.text)
    }
    // Hand off to noVNC's bundled vnc.html with autoconnect. The path param
    // tells noVNC where to open the WebSocket; we forward the same token
    // so the upgrade hits verifyJwt() again.
    const wsPath = `websockify?token=${encodeURIComponent(token)}`
    const target = `/vnc/vnc.html?autoconnect=1&resize=scale&path=${encodeURIComponent(wsPath)}`
    res.writeHead(302, { location: target })
    return res.end()
  }

  if (path === '/vnc' || path === '/vnc/') {
    res.writeHead(302, { location: '/vnc/vnc.html' })
    return res.end()
  }

  if (path.startsWith('/vnc/')) {
    return serveStatic(req, res, NOVNC_DIR, path.slice('/vnc/'.length))
  }

  if (path === '/healthz') {
    res.writeHead(200).end('ok')
    return
  }

  res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found')
})

const wss = new WebSocketServer({ noServer: true })

server.on('upgrade', (req, socket, head) => {
  let url
  try { url = new URL(req.url, 'http://x') } catch { socket.destroy(); return }
  if (url.pathname !== '/websockify') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n'); socket.destroy(); return
  }
  const token = url.searchParams.get('token')
  const payload = token && verifyJwt(token)
  if (!payload) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return
  }
  // Asked again here: the page may have been loaded a while ago, and the
  // display may have passed to another session since.
  if (!display.admit(payload).ok) {
    socket.write('HTTP/1.1 409 Conflict\r\n\r\n'); socket.destroy(); return
  }

  // Negotiate the binary subprotocol noVNC expects, then bridge frames
  // verbatim between the user's browser and the local websockify.
  wss.handleUpgrade(req, socket, head, (client) => {
    const upstream = new WebSocket(`ws://127.0.0.1:${WEBSOCKIFY_PORT}/`, ['binary'])

    const cleanup = () => {
      detach()
      try { client.close() } catch {}
      try { upstream.close() } catch {}
    }
    // The view ends when its link expires or another session takes the
    // display, whatever the viewer is doing.
    const detach = display.attach(payload, (why) => {
      console.log(`[auth-proxy] view of ${payload.sid} closed: ${why}`)
      try { client.close(4001, why) } catch {}
      try { upstream.close() } catch {}
    })
    client.on('close', cleanup)
    client.on('error', cleanup)

    upstream.on('open', () => {
      client.on('message', (data, isBinary) => upstream.send(data, { binary: isBinary }))
      upstream.on('message', (data, isBinary) => client.send(data, { binary: isBinary }))
      client.on('close', cleanup)
      upstream.on('close', cleanup)
      client.on('error', cleanup)
      upstream.on('error', cleanup)
    })
    upstream.on('error', (err) => {
      console.error('[auth-proxy] upstream ws error:', err.message)
      cleanup()
    })
  })
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[auth-proxy] listening on :${PORT}, novnc dir ${NOVNC_DIR}, upstream :${WEBSOCKIFY_PORT}`)
})
