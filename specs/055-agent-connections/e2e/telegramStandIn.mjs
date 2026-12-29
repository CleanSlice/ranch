// A stand-in for Telegram's Bot API, for checking agent connections on one
// machine: no real bot, no token to hand around, and no call that leaves it
// (specs/055-agent-connections, research R3).
//
//   node specs/055-agent-connections/e2e/telegramStandIn.mjs      PORT=<n> pins the port
//
// It prints its address. Start the API with CHANNEL_CHECK_TELEGRAM_API set to
// that address: the API then asks this file instead of Telegram. The API
// honours the variable only in a run from source and only for a loopback
// address; its start report says which of the two happened.
//
// What it answers, as Telegram does, to GET or POST /bot<token>/<method>:
//   getMe, getWebhookInfo   any token of the right shape is docs_helper_bot
//   REFUSED                 a token Telegram does not know: 401
//   WITH_WEBHOOK            a bot that already has a webhook set
//   another shape of token, or another method: 404
// And to a check that drives it:
//   POST /__refuse-all      refuse every token from now on (a token revoked later)
//   POST /__accept          undo that
//   GET  /__calls           how many Telegram calls it has seen, refused ones too
import { createServer } from 'node:http';

// Made up: the shape Telegram gives (a number, a colon, 35 characters), filler inside.
const REFUSED = '100000401:REFUSED-REFUSED-REFUSED-REFUSED-000';
const WITH_WEBHOOK = '100000409:WEBHOOK-WEBHOOK-WEBHOOK-WEBHOOK-000';
const SHAPE = /^\d{6,16}:[A-Za-z0-9_-]{30,128}$/;

const BOT = { id: 123456789, is_bot: true, first_name: 'Docs Helper', username: 'docs_helper_bot' };
const failure = (code, description) => [code, { ok: false, error_code: code, description }];

let refuseAll = false;
let calls = 0;

function answer(method, path) {
  if (method === 'POST' && (path === '/__refuse-all' || path === '/__accept')) {
    refuseAll = path === '/__refuse-all';
    return [200, { ok: true, refuseAll }];
  }
  if (method === 'GET' && path === '/__calls') return [200, { calls }];

  calls += 1;
  const [, token, what] = /^\/bot([^/]*)\/(getMe|getWebhookInfo)$/.exec(path) ?? [];
  if (!what || !SHAPE.test(token) || (method !== 'GET' && method !== 'POST')) return failure(404, 'Not Found');
  if (refuseAll || token === REFUSED) return failure(401, 'Unauthorized');
  if (what === 'getMe') return [200, { ok: true, result: BOT }];
  const url = token === WITH_WEBHOOK ? 'https://example.com/hook' : '';
  return [200, { ok: true, result: { url, has_custom_certificate: false, pending_update_count: 0 } }];
}

const server = createServer((req, res) => {
  req.resume();
  const [status, body] = answer(req.method, new URL(req.url, 'http://127.0.0.1').pathname);
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
});

server.listen(Number(process.env.PORT) || 0, '127.0.0.1', () => {
  const address = `http://127.0.0.1:${server.address().port}`;
  console.log(`Telegram stand-in: ${address}`);
  console.log(`  start the API with   CHANNEL_CHECK_TELEGRAM_API=${address}`);
  console.log(`  a refused token      ${REFUSED}`);
  console.log(`  a bot with a webhook ${WITH_WEBHOOK}`);
  console.log(`  refuse every token   POST ${address}/__refuse-all   (undo: POST ${address}/__accept)`);
  console.log(`  calls seen           GET  ${address}/__calls`);
});
