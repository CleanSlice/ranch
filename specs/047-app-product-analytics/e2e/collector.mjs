// Spec 047 e2e: a local stand-in for the analytics service.
//
// Accepts whatever the browser SDK sends, on any path, answers 200 with CORS
// open, decodes the body (gzip, base64 form, or plain JSON) and appends every
// event it carries to a JSON-lines file, one event per line, with the path it
// came in on. The checks in analytics.mjs read that file.
//
//   node collector.mjs <port> <out.jsonl>
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { gunzipSync } from 'node:zlib';

const port = Number(process.argv[2] ?? 8010);
const out = process.argv[3] ?? 'events.jsonl';
writeFileSync(out, '');

function decode(buf, url) {
  const compression = url.searchParams.get('compression');
  let text;
  if (compression === 'gzip-js' || (buf[0] === 0x1f && buf[1] === 0x8b)) {
    text = gunzipSync(buf).toString('utf8');
  } else {
    text = buf.toString('utf8');
  }
  if (text.startsWith('data=')) {
    const data = decodeURIComponent(text.slice(5).replace(/\+/g, ' '));
    text = Buffer.from(data, 'base64').toString('utf8');
  }
  try {
    return JSON.parse(text);
  } catch {
    return { unparsed: text };
  }
}

createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);
    const raw = Buffer.concat(chunks);
    let events = [];
    if (raw.length) {
      const body = decode(raw, url);
      events = Array.isArray(body) ? body : Array.isArray(body?.batch) ? body.batch : [body];
    }
    for (const event of events) {
      appendFileSync(out, `${JSON.stringify({ path: url.pathname, raw: raw.length, event })}\n`);
    }
    if (!events.length) appendFileSync(out, `${JSON.stringify({ path: url.pathname, raw: 0, event: null })}\n`);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":1}');
  });
// No host: Node listens on both IPv4 and IPv6, so `localhost` reaches it
// whichever one the browser resolves it to.
}).listen(port, () => console.log(`collector on ${port} -> ${out}`));
