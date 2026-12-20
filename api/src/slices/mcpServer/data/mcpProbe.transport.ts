import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  JSONRPCMessageSchema,
  type JSONRPCMessage,
} from '@modelcontextprotocol/sdk/types.js';
import type { OutsideAddressService } from '#/setup/outsideAddress';
import { REMOTE_ANSWER_CHARS, quotedRemoteText } from '#/setup/remoteText';
import {
  McpProbeHttpError,
  type McpProbeHeaders,
} from '../domain/mcpProbe.types';
import type { McpServerTransportTypes } from '../domain/mcpServer.types';

/**
 * The two MCP client transports as a probe speaks them: over the
 * outside-address rule's fetch (RANCH-79).
 *
 * Why not the SDK's own. Its transports (1.10.0) call the global `fetch`
 * themselves and take no fetch to use instead, and that fetch resolves the
 * name again for every request. The probe's check before the handshake then
 * says nothing about where the handshake goes: a name can answer the check
 * with a public address and the next lookup with one inside the
 * installation, and the stored credential travels with the request. A
 * dispatcher with a pinned lookup is not a way out either: the image runs
 * on Bun, whose fetch ignores a dispatcher and resolves the name itself
 * (measured on Bun 1.4.3 and 1.4.4, the image's version).
 *
 * So every request here is one call of the rule's fetch: the name is
 * resolved once for that request, every address it gave is checked, and the
 * connection is opened only to those addresses. A redirect is never
 * followed; it comes back as its status. A request the rule refuses is not
 * made, and its refusal is the probe's finding.
 *
 * These carry what a probe needs and no more: one handshake and one
 * `tools/list`. No listening stream on streamable HTTP, no reconnect, no
 * resumption, no OAuth flow (a 401 is the finding). The SDK's `Client`
 * still drives them, so the protocol itself is the SDK's.
 *
 * When the SDK is upgraded to a version whose transports take a `fetch`,
 * hand them `OutsideAddressService.fetch` and delete this file.
 */
type RuleFetch = OutsideAddressService['fetch'];

/** A handshake answer or a tool list is small; past this it is not one. */
const ANSWER_MAX_BYTES = 8 * 1024 * 1024;

export function probeTransport(
  target: URL,
  transport: McpServerTransportTypes,
  headers: McpProbeHeaders,
  outside: Pick<OutsideAddressService, 'fetch'>,
): Transport {
  return transport === 'sse'
    ? new ProbeSseTransport(target, headers, outside.fetch)
    : new ProbeStreamableTransport(target, headers, outside.fetch);
}

abstract class ProbeTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  sessionId?: string;

  private readonly stop = new AbortController();
  protected closed = false;

  constructor(
    protected readonly url: URL,
    private readonly credential: McpProbeHeaders,
    private readonly ruleFetch: RuleFetch,
  ) {}

  abstract start(): Promise<void>;
  abstract send(message: JSONRPCMessage): Promise<void>;

  close(): Promise<void> {
    this.ended();
    return Promise.resolve();
  }

  /** One request under the rule: checked, pinned, no redirect followed. */
  protected request(
    target: URL,
    init: { method: 'GET' | 'POST'; headers: McpProbeHeaders; body?: string },
  ): Promise<Response> {
    return this.ruleFetch(target, {
      method: init.method,
      // What the protocol needs wins over a stored header of the same name.
      headers: { ...this.credential, ...init.headers },
      ...(init.body === undefined ? {} : { body: init.body }),
      redirect: 'manual',
      signal: this.stop.signal,
      maxBytes: ANSWER_MAX_BYTES,
    });
  }

  /** One JSON-RPC message from the server, handed to the SDK client. */
  protected deliver(raw: unknown): void {
    let message: JSONRPCMessage;
    try {
      message = JSONRPCMessageSchema.parse(raw);
    } catch (error) {
      this.onerror?.(asError(error));
      return;
    }
    this.onmessage?.(message);
  }

  /**
   * Reads an event stream until it ends. A stream that ends or breaks while
   * the probe is still talking closes the transport, so a request waiting
   * for its answer fails at once instead of at its timeout.
   */
  protected listen(
    body: ReadableStream<Uint8Array>,
    onEvent: (event: string, data: string) => void,
  ): Promise<void> {
    return readEvents(body, onEvent).then(
      () => this.ended(),
      (error: unknown) => {
        if (!this.closed) this.onerror?.(asError(error));
        this.ended();
      },
    );
  }

  /** `data` of a `message` event: one JSON-RPC message. */
  protected deliverData(data: string): void {
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch (error) {
      this.onerror?.(asError(error));
      return;
    }
    this.deliver(raw);
  }

  private ended(): void {
    if (this.closed) return;
    this.closed = true;
    this.stop.abort();
    this.onclose?.();
  }
}

/**
 * Streamable HTTP: every message is a POST to the endpoint, and the answer
 * to a request comes back in that POST's own response, as JSON or as an
 * event stream.
 */
class ProbeStreamableTransport extends ProbeTransport {
  start(): Promise<void> {
    return Promise.resolve();
  }

  async send(message: JSONRPCMessage): Promise<void> {
    const res = await this.request(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}),
      },
      body: JSON.stringify(message),
    });
    const session = res.headers.get('mcp-session-id');
    if (session) this.sessionId = session;
    if (!res.ok) throw await refusal(res);

    const awaitsAnswer = 'method' in message && 'id' in message;
    if (res.status === 202 || !awaitsAnswer) {
      await drop(res);
      return;
    }
    const type = res.headers.get('content-type') ?? '';
    if (type.includes('text/event-stream') && res.body) {
      // Not awaited: the answer arrives while the client waits for it.
      void this.listenForAnswer(res.body);
      return;
    }
    if (type.includes('application/json')) {
      const data = (await res.json()) as unknown;
      for (const one of Array.isArray(data) ? data : [data]) this.deliver(one);
      return;
    }
    await drop(res);
    // A header is the server's own text: quoted, short, and last.
    throw new Error(
      'The endpoint did not answer as MCP: its content type is ' +
        (quotedRemoteText(type) || 'missing'),
    );
  }

  /** The stream of one response: it ending is not the transport ending. */
  private listenForAnswer(body: ReadableStream<Uint8Array>): Promise<void> {
    return readEvents(body, (event, data) => {
      if (event === 'message') this.deliverData(data);
    }).catch((error: unknown) => {
      if (!this.closed) this.onerror?.(asError(error));
    });
  }
}

/**
 * The older SSE transport: one stream opened with a GET, on which the server
 * first names the endpoint to post to and then sends its answers.
 */
class ProbeSseTransport extends ProbeTransport {
  private endpoint: URL | null = null;

  async start(): Promise<void> {
    const res = await this.request(this.url, {
      method: 'GET',
      headers: { accept: 'text/event-stream' },
    });
    if (res.status !== 200) throw await refusal(res);
    const type = res.headers.get('content-type') ?? '';
    const body = res.body;
    if (!type.includes('text/event-stream') || !body) {
      await drop(res);
      throw new Error('The endpoint did not open an event stream');
    }
    await new Promise<void>((resolve, reject) => {
      void this.listen(body, (event, data) => {
        if (event === 'message') {
          this.deliverData(data);
          return;
        }
        if (event !== 'endpoint') return;
        try {
          this.endpoint = this.endpointFrom(data);
          resolve();
        } catch (error) {
          reject(asError(error));
          void this.close();
        }
      }).then(() =>
        reject(new Error('The event stream ended before it named an endpoint')),
      );
    });
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (!this.endpoint) throw new Error('Not connected');
    const res = await this.request(this.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(message),
    });
    if (!res.ok) throw await refusal(res);
    await drop(res);
  }

  /**
   * The stream names where to post. It is the server's word, so it stays on
   * the server's own origin, the way the SDK holds it; the rule then checks
   * it again at every request like any other address.
   */
  private endpointFrom(data: string): URL {
    const endpoint = new URL(data, this.url);
    if (endpoint.origin !== this.url.origin) {
      throw new Error(
        'The event stream named an endpoint on another host, which a probe does not post to',
      );
    }
    return endpoint;
  }
}

/** A status instead of MCP: what the service reasons about. */
async function refusal(res: Response): Promise<McpProbeHttpError> {
  if (res.status >= 300 && res.status < 400) {
    await drop(res);
    return new McpProbeHttpError(
      res.status,
      `The endpoint answered with a redirect (HTTP ${res.status}), which a probe does not follow`,
    );
  }
  if (res.status === 401) {
    await drop(res);
    return new McpProbeHttpError(401, 'Unauthorized');
  }
  // What the server said is its own text, and a probe's result is read by
  // an Admin and by the Ranch assistant: the status leads, the answer comes
  // last, quoted, on one line and short.
  const said = quotedRemoteText(
    await res.text().catch(() => ''),
    REMOTE_ANSWER_CHARS,
  );
  return new McpProbeHttpError(
    res.status,
    `The endpoint answered HTTP ${res.status}${said ? `. It said: ${said}` : ''}`,
  );
}

/** Lets a connection go without reading what is left on it. */
async function drop(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => undefined);
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * A server-sent event stream, read to its end: `event` and `data` fields,
 * an empty line dispatches. Lines end with LF, CRLF or CR. Comments, ids
 * and retry hints are of no use to a probe and are passed over.
 */
async function readEvents(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: string, data: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let event = '';
  let data: string[] = [];

  const line = (text: string): void => {
    if (text === '') {
      if (data.length > 0) onEvent(event || 'message', data.join('\n'));
      event = '';
      data = [];
      return;
    }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon === -1 ? text : text.slice(0, colon);
    let value = colon === -1 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let start = 0;
    for (let i = 0; i < buffer.length; i++) {
      const ch = buffer[i];
      if (ch === '\n') {
        line(buffer.slice(start, i));
        start = i + 1;
      } else if (ch === '\r') {
        // The last character read may be the first half of a CRLF.
        if (i + 1 === buffer.length) break;
        line(buffer.slice(start, i));
        if (buffer[i + 1] === '\n') i++;
        start = i + 1;
      }
    }
    buffer = buffer.slice(start);
  }
}
