import type { Socket } from 'socket.io';
import { BridleClientWsHandler } from './bridleClientWs.handler';
import type { BridleAttachmentService, IBridleSendOptions } from '../domain';

/**
 * What the browser is told about a message it sent (CLEAN-102). The value
 * `handleMessage` returns is the socket.io acknowledgement: Nest passes it to
 * the callback the browser supplied. Before this, a send was fire-and-forget
 * and a bubble looked the same whether or not anyone received it.
 */
function makeHandler(expand: BridleAttachmentService['expand']) {
  const forwarded: Array<IBridleSendOptions | undefined> = [];
  const hub = {
    sendToAgent: (
      _clientId: string,
      _agentId: string,
      _text: string,
      _parts: unknown[],
      _attachments: unknown,
      options?: IBridleSendOptions,
    ) => {
      forwarded.push(options);
      return { status: 'accepted', messageId: 'from-hub', ts: 42 };
    },
  };
  const handler = new BridleClientWsHandler(
    hub as never,
    { expand } as BridleAttachmentService,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    // Nobody here is a console person the access lists apply to.
    {
      admits: () => Promise.resolve(true),
      admitsFrom: () => Promise.resolve(true),
    } as never,
  );
  const emitted: string[] = [];
  const client = {
    id: 'socket-1',
    data: { clientId: 'admin', agentId: 'agent-1' },
    emit: (event: string) => {
      emitted.push(event);
      return true;
    },
    disconnect: () => undefined,
  } as unknown as Socket;
  return { handler, client, forwarded, emitted };
}

const passThrough: BridleAttachmentService['expand'] = async (_a, text) => ({
  text,
  parts: [],
  attachments: [],
});

describe('BridleClientWsHandler — acknowledging a sent message', () => {
  it('answers with what the hub decided', async () => {
    const { handler, client } = makeHandler(passThrough);

    const ack = await handler.handleMessage(client, {
      text: 'hello',
      clientMessageId: 'c1',
    });

    expect(ack).toEqual({ status: 'accepted', messageId: 'from-hub', ts: 42 });
  });

  it('asks the hub for an honest outcome only when the browser minted an id', async () => {
    const { handler, client, forwarded } = makeHandler(passThrough);

    await handler.handleMessage(client, {
      text: 'hello',
      clientMessageId: 'c1',
    });
    await handler.handleMessage(client, { text: 'from the embed widget' });

    expect(forwarded[0]).toMatchObject({
      socketId: 'socket-1',
      clientMessageId: 'c1',
      withAck: true,
      displayText: 'hello',
    });
    expect(forwarded[1]?.withAck).toBeUndefined();
    expect(forwarded[1]?.clientMessageId).toBeUndefined();
  });

  it('rejects a message with nothing in it', async () => {
    const { handler, client, forwarded } = makeHandler(passThrough);

    const ack = await handler.handleMessage(client, {
      text: '',
      clientMessageId: 'c1',
    });

    expect(ack).toEqual({ status: 'rejected', code: 'EMPTY' });
    expect(forwarded).toHaveLength(0);
  });

  it('rejects when an attachment cannot be read, and still raises the notice', async () => {
    const { handler, client, emitted } = makeHandler(async () => {
      throw new Error('file is gone');
    });

    const ack = await handler.handleMessage(client, {
      text: 'look',
      attachmentIds: ['a1'],
      clientMessageId: 'c1',
    });

    expect(ack).toEqual({
      status: 'rejected',
      code: 'ATTACHMENT_FAILED',
      message: 'file is gone',
    });
    expect(emitted).toEqual(['message_error']);
  });
});

/**
 * Who is counted by address (RANCH-55): a visitor without an account — an
 * anonymous visitor or a share-link guest — read behind one trusted proxy;
 * never a signed-in person.
 */
describe('BridleClientWsHandler — the address of a visitor without an account', () => {
  const handshake = {
    address: '10.0.0.5',
    headers: { 'x-forwarded-for': '6.6.6.6, 1.2.3.4' },
  };

  it.each(['anonymous', 'share'])(
    'passes the address behind the proxy for a %s visitor',
    async (kind) => {
      const { handler, client, forwarded } = makeHandler(passThrough);
      Object.assign(client, {
        handshake,
        data: { clientId: 'anon-x', agentId: 'agent-1', kind },
      });

      await handler.handleMessage(client, {
        text: 'hi',
        clientMessageId: 'c1',
      });

      expect(forwarded[0]?.visitorAddress).toBe('1.2.3.4');
    },
  );

  it('passes no address for a signed-in person', async () => {
    const { handler, client, forwarded } = makeHandler(passThrough);
    Object.assign(client, {
      handshake,
      data: { clientId: 'user-1', agentId: 'agent-1', kind: 'jwt' },
    });

    await handler.handleMessage(client, { text: 'hi', clientMessageId: 'c1' });

    expect(forwarded[0]?.visitorAddress).toBeUndefined();
  });
});
