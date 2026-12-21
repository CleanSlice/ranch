import { createHash, randomBytes } from 'crypto';
import { HttpException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { SECRET_COLUMNS, secretValueHash } from './secretColumns';
import { secretColumnsExtension } from './secretColumns.extension';
import {
  SealedValueRefusal,
  isSealed,
  open,
  seal,
  type ISecretsKey,
} from './secretEnvelope';

/**
 * No database here. The extension is put on a real client, and one more
 * extension is put after it that never reaches the engine: it keeps what it
 * was asked and answers what the test stored. Prisma runs query extensions
 * in the order they were added, so that last one stands where the database
 * is: what it sees is what would be written, and what it returns is what
 * would be read. A client makes no connection until a query reaches the
 * engine, and none does.
 *
 * What needs an engine (an interactive transaction, a batch, raw SQL) is in
 * the README of this folder, with how it was run.
 */
const newKey = (): ISecretsKey => ({ version: 1, bytes: randomBytes(32) });
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

interface ICall {
  model: string;
  operation: string;
  args: any;
}

function harness(key: ISecretsKey | null) {
  const calls: ICall[] = [];
  let answer: unknown = null;
  const base = new PrismaClient({
    datasourceUrl: 'postgresql://nobody@127.0.0.1:1/none',
  });
  const client = base.$extends(secretColumnsExtension({ key })).$extends({
    query: {
      $allModels: {
        // eslint-disable-next-line @typescript-eslint/require-await
        async $allOperations({ model, operation, args }) {
          calls.push({ model, operation, args });
          return answer as never;
        },
      },
    },
  });
  return {
    client,
    calls,
    /** What the database would return to the next query. */
    stores(value: unknown) {
      answer = value;
    },
    last(): ICall {
      return calls[calls.length - 1];
    },
  };
}

const KEY_PLAIN = 'sk-made-up-0000-not-a-key';
const G_N = { column: 'Setting.value', row: ['g', 'n'] };
const TOKEN_PLAIN = 'ap_made-up-pair-credential-0000';

describe('secretColumnsExtension, with a key', () => {
  it('seals a secret column on create and gives the caller the value back as it was given', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores({ id: 'c1', provider: 'anthropic', apiKey: null });
    const data = {
      provider: 'anthropic',
      model: 'made-up-1',
      apiKey: KEY_PLAIN,
    };

    await h.client.llmCredential.create({ data });

    const written = h.last().args.data;
    expect(written.provider).toBe('anthropic');
    expect(isSealed(written.apiKey)).toBe(true);
    expect(JSON.stringify(h.last().args)).not.toContain(KEY_PLAIN);
    expect(open(written.apiKey, key, 'LlmCredential.apiKey')).toBe(KEY_PLAIN);
    // The caller's object is not changed: a retry with it seals once more,
    // from the plain value, never the sealed one.
    expect(data.apiKey).toBe(KEY_PLAIN);
  });

  it('opens what a read returns, and leaves a legacy value as it is', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores([
      { id: 'c1', apiKey: seal(KEY_PLAIN, key, 'LlmCredential.apiKey') },
      { id: 'c2', apiKey: 'sk-stored-before-any-key' },
    ]);

    const rows = await h.client.llmCredential.findMany();

    expect(rows.map((r) => r.apiKey)).toEqual([
      KEY_PLAIN,
      'sk-stored-before-any-key',
    ]);
  });

  it('opens the row a write answers with: create, update, upsert, delete', async () => {
    const key = newKey();
    const h = harness(key);
    const stored = {
      id: 's1',
      group: 'integrations',
      name: 'github_pat',
      value: seal('ghp_made_up', key, {
        column: 'Setting.value',
        row: ['integrations', 'github_pat'],
      }),
    };
    const where = { group_name: { group: 'integrations', name: 'github_pat' } };

    h.stores({ ...stored });
    const created = await h.client.setting.create({
      data: { group: 'integrations', name: 'github_pat', value: 'ghp_made_up' },
    });
    h.stores({ ...stored });
    const updated = await h.client.setting.update({
      where,
      data: { value: 'ghp_made_up' },
    });
    h.stores({ ...stored });
    const upserted = await h.client.setting.upsert({
      where,
      create: {
        group: 'integrations',
        name: 'github_pat',
        value: 'ghp_made_up',
      },
      update: { value: 'ghp_made_up' },
    });
    h.stores({ ...stored });
    const deleted = await h.client.setting.delete({ where });

    for (const row of [created, updated, upserted, deleted]) {
      expect(row.value).toBe('ghp_made_up');
    }
  });

  it('seals both halves of an upsert, and the set form of an update', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores(null);

    await h.client.setting.upsert({
      where: { group_name: { group: 'g', name: 'n' } },
      create: { group: 'g', name: 'n', value: 'made-up-value' },
      update: { value: { set: 'made-up-value' } },
    });

    const { create, update, where } = h.last().args;
    expect(open(create.value, key, G_N)).toBe('made-up-value');
    expect(open(update.value.set, key, G_N)).toBe('made-up-value');
    expect(create.value).not.toBe(update.value.set);
    expect(where).toEqual({ group_name: { group: 'g', name: 'n' } });
  });

  it('seals updateMany and every row of createMany', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores({ count: 2 });

    await h.client.agentEventDestination.updateMany({
      where: { id: 'slack' },
      data: { botToken: 'xoxb-made-up', lastDeliveryOk: true },
    });
    const many = h.last().args;
    expect(
      open(many.data.botToken, key, {
        column: 'AgentEventDestination.botToken',
        row: ['slack'],
      }),
    ).toBe('xoxb-made-up');
    expect(many.data.lastDeliveryOk).toBe(true);
    expect(many.where).toEqual({ id: 'slack' });

    await h.client.setting.createMany({
      data: [
        { group: 'g', name: 'a', value: 'one' },
        { group: 'g', name: 'b', value: 'two' },
      ],
    });
    const rows = h.last().args.data;
    expect(
      rows.map((r: any) =>
        open(r.value, key, { column: 'Setting.value', row: [r.group, r.name] }),
      ),
    ).toEqual(['one', 'two']);
  });

  it('leaves null, a missing column and every other column alone', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores(null);

    await h.client.mcpServer.update({
      where: { id: 'm1' },
      data: {
        authValue: null,
        name: 'docs',
        url: 'https://tools.example.com/mcp',
      },
    });
    expect(h.last().args.data).toEqual({
      authValue: null,
      name: 'docs',
      url: 'https://tools.example.com/mcp',
    });

    await h.client.mcpServer.update({
      where: { id: 'm1' },
      data: { enabled: false },
    });
    expect(h.last().args.data).toEqual({ enabled: false });
  });

  it('does not open a column that was not selected, and opens one that was', async () => {
    const key = newKey();
    const h = harness(key);

    h.stores([{ group: 'g', name: 'n', updatedAt: new Date(0) }]);
    const narrow = await h.client.setting.findMany({
      select: { group: true, name: true, updatedAt: true },
    });
    expect(narrow).toEqual([{ group: 'g', name: 'n', updatedAt: new Date(0) }]);
    expect(h.last().args).toEqual({
      select: { group: true, name: true, updatedAt: true },
    });

    h.stores({ apiKey: seal('v', key, 'LlmCredential.apiKey') });
    const one = await h.client.llmCredential.findFirst({
      select: { apiKey: true },
    });
    expect(one).toEqual({ apiKey: 'v' });
  });

  it('seals a write made through a relation', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores(null);

    await h.client.agent.update({
      where: { id: 'a1' },
      data: {
        name: 'Docs Helper',
        llmCredential: {
          create: {
            provider: 'anthropic',
            model: 'made-up-1',
            apiKey: KEY_PLAIN,
          },
        },
        peers: {
          create: [
            {
              origin: 'external',
              token: TOKEN_PLAIN,
              outboundToken: 'out-made-up',
              cardSnapshot: {},
              cardUrl: 'https://agents.example.com/card.json',
              cardReadAt: new Date(0),
            },
          ],
          updateMany: {
            where: { origin: 'external' },
            data: { outboundToken: 'out-made-up-2' },
          },
          upsert: {
            where: { id: 'p1' },
            create: {
              cardSnapshot: {},
              cardUrl: 'https://agents.example.com/card.json',
              cardReadAt: new Date(0),
              outboundToken: 'out-made-up-3',
            },
            update: { outboundToken: 'out-made-up-4' },
          },
        },
      },
    });

    const data = h.last().args.data;
    expect(JSON.stringify(data)).not.toMatch(/made-up-0000|out-made-up/);
    expect(
      open(data.llmCredential.create.apiKey, key, 'LlmCredential.apiKey'),
    ).toBe(KEY_PLAIN);
    const peer = data.peers.create[0];
    expect(open(peer.token, key, 'AgentPeer.token')).toBe(TOKEN_PLAIN);
    expect(peer.tokenHash).toBe(sha(TOKEN_PLAIN));
    expect(open(peer.outboundToken, key, 'AgentPeer.outboundToken')).toBe(
      'out-made-up',
    );
    expect(
      open(
        data.peers.updateMany.data.outboundToken,
        key,
        'AgentPeer.outboundToken',
      ),
    ).toBe('out-made-up-2');
    expect(
      open(
        data.peers.upsert.create.outboundToken,
        key,
        'AgentPeer.outboundToken',
      ),
    ).toBe('out-made-up-3');
    expect(
      open(
        data.peers.upsert.update.outboundToken,
        key,
        'AgentPeer.outboundToken',
      ),
    ).toBe('out-made-up-4');
    expect(data.name).toBe('Docs Helper');
  });

  it('seals an update through a to-one relation in both of its forms', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores(null);

    await h.client.agent.update({
      where: { id: 'a1' },
      data: { llmCredential: { update: { apiKey: 'direct-made-up' } } },
    });
    expect(
      open(
        h.last().args.data.llmCredential.update.apiKey,
        key,
        'LlmCredential.apiKey',
      ),
    ).toBe('direct-made-up');

    await h.client.agent.update({
      where: { id: 'a1' },
      data: {
        llmCredential: {
          update: {
            where: { status: 'active' },
            data: { apiKey: 'wrapped-made-up' },
          },
        },
      },
    });
    expect(
      open(
        h.last().args.data.llmCredential.update.data.apiKey,
        key,
        'LlmCredential.apiKey',
      ),
    ).toBe('wrapped-made-up');
  });

  it('opens what a read returns through a relation, at any depth', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores([
      {
        id: 'a1',
        name: 'Docs Helper',
        llmCredential: {
          id: 'c1',
          apiKey: seal(KEY_PLAIN, key, 'LlmCredential.apiKey'),
        },
        peers: [
          {
            id: 'p1',
            token: seal(TOKEN_PLAIN, key, 'AgentPeer.token'),
            outboundToken: null,
            peerAgent: {
              id: 'a2',
              llmCredential: {
                apiKey: seal('second-made-up', key, 'LlmCredential.apiKey'),
              },
            },
          },
        ],
      },
    ]);

    const [agent] = (await h.client.agent.findMany({
      include: {
        llmCredential: true,
        peers: { include: { peerAgent: { include: { llmCredential: true } } } },
      },
    })) as any[];

    expect(agent.llmCredential.apiKey).toBe(KEY_PLAIN);
    expect(agent.peers[0].token).toBe(TOKEN_PLAIN);
    expect(agent.peers[0].outboundToken).toBeNull();
    expect(agent.peers[0].peerAgent.llmCredential.apiKey).toBe(
      'second-made-up',
    );
  });

  // `agent.findUnique(…).peers()` is a query of Agent whose answer is
  // already the peers: the client takes the relation out of the row below
  // the extension (seen on a real database, README of this folder).
  it('opens what the fluent form of a relation answers with', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores([
      {
        id: 'p1',
        token: seal(TOKEN_PLAIN, key, 'AgentPeer.token'),
        outboundToken: null,
      },
    ]);

    const peers = await h.client.agent
      .findUnique({ where: { id: 'a1' } })
      .peers();

    expect(h.last().model).toBe('Agent');
    expect(peers?.[0].token).toBe(TOKEN_PLAIN);

    // To one row, and to a model that holds nothing sealed.
    h.stores({ id: 'a1', name: 'Docs Helper' });
    const agent = await h.client.agentPeer
      .findUnique({ where: { id: 'p1' } })
      .agent();
    expect(agent?.name).toBe('Docs Helper');
  });

  it('writes the hash of a pair credential with it, and clears it with it', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores(null);

    await h.client.agentPeer.create({
      data: {
        agentId: 'a1',
        peerAgentId: 'a2',
        token: TOKEN_PLAIN,
        cardSnapshot: {},
        cardUrl: 'https://agents.example.com/card.json',
        cardReadAt: new Date(0),
      },
    });
    expect(h.last().args.data.tokenHash).toBe(sha(TOKEN_PLAIN));
    expect(secretValueHash(TOKEN_PLAIN)).toBe(sha(TOKEN_PLAIN));

    await h.client.agentPeer.update({
      where: { id: 'p1' },
      data: { token: null },
    });
    expect(h.last().args.data).toEqual({ token: null, tokenHash: null });

    await h.client.agentPeer.update({
      where: { id: 'p1' },
      data: { openToVisitors: true },
    });
    expect(h.last().args.data).toEqual({ openToVisitors: true });
  });

  it('does not touch where, orderBy or what a count and a deleteMany answer', async () => {
    const key = newKey();
    const h = harness(key);

    h.stores(null);
    await h.client.agentPeer.findFirst({
      where: { token: TOKEN_PLAIN, tokenHash: null },
      orderBy: { createdAt: 'asc' },
    });
    expect(h.last().args).toEqual({
      where: { token: TOKEN_PLAIN, tokenHash: null },
      orderBy: { createdAt: 'asc' },
    });

    h.stores(3);
    expect(await h.client.llmCredential.count()).toBe(3);
    h.stores({ count: 1 });
    expect(await h.client.agentEventDestination.deleteMany({})).toEqual({
      count: 1,
    });
  });

  it('refuses to hand out a sealed value it cannot open, without a word of it', async () => {
    const h = harness(newKey());
    const foreign = seal(KEY_PLAIN, newKey(), 'LlmCredential.apiKey');
    h.stores([{ id: 'c1', apiKey: foreign }]);

    const failure = await h.client.llmCredential.findMany().then(
      () => null,
      (err: Error) => err,
    );

    expect(failure).toBeInstanceOf(SealedValueRefusal);
    expect(failure?.message).toContain('LlmCredential.apiKey');
    expect(failure?.message).toContain('RANCH_SECRETS_KEY');
    expect(failure?.message).not.toContain(foreign);
  });
});

describe('secretColumnsExtension, with no key', () => {
  // The installation that never set a key: the same bytes go in, the same
  // bytes come out, and the only thing added is the hash a lookup needs.
  it('writes every secret column exactly as it was given', async () => {
    const h = harness(null);
    h.stores(null);
    const writes: [string, () => Promise<unknown>, unknown][] = [
      [
        'llmCredential.create',
        () =>
          h.client.llmCredential.create({
            data: {
              provider: 'anthropic',
              model: 'made-up-1',
              apiKey: KEY_PLAIN,
            },
          }),
        {
          data: {
            provider: 'anthropic',
            model: 'made-up-1',
            apiKey: KEY_PLAIN,
          },
        },
      ],
      [
        'mcpServer.update',
        () =>
          h.client.mcpServer.update({
            where: { id: 'm1' },
            data: { authValue: '{"X-Foo":"made-up"}' },
          }),
        { where: { id: 'm1' }, data: { authValue: '{"X-Foo":"made-up"}' } },
      ],
      [
        'setting.upsert',
        () =>
          h.client.setting.upsert({
            where: { group_name: { group: 'g', name: 'n' } },
            create: { group: 'g', name: 'n', value: 'v' },
            update: { value: 'v' },
          }),
        {
          where: { group_name: { group: 'g', name: 'n' } },
          create: { group: 'g', name: 'n', value: 'v' },
          update: { value: 'v' },
        },
      ],
      [
        'agentEventDestination.upsert',
        () =>
          h.client.agentEventDestination.upsert({
            where: { id: 'slack' },
            create: {
              id: 'slack',
              kind: 'webhook',
              webhookUrl: 'https://hooks.example.com/services/made-up',
              hint: 'e-up',
              updatedBy: 'u1',
            },
            update: {
              webhookUrl: 'https://hooks.example.com/services/made-up',
            },
          }),
        {
          where: { id: 'slack' },
          create: {
            id: 'slack',
            kind: 'webhook',
            webhookUrl: 'https://hooks.example.com/services/made-up',
            hint: 'e-up',
            updatedBy: 'u1',
          },
          update: { webhookUrl: 'https://hooks.example.com/services/made-up' },
        },
      ],
    ];
    for (const [name, write, expected] of writes) {
      await write();
      expect({ name, args: h.last().args }).toEqual({ name, args: expected });
    }
  });

  it('reads every secret column exactly as it is stored', async () => {
    const h = harness(null);
    const rows = [
      { id: 'c1', apiKey: KEY_PLAIN },
      { id: 'c2', apiKey: '' },
    ];
    h.stores(rows.map((r) => ({ ...r })));
    expect(await h.client.llmCredential.findMany()).toEqual(rows);

    h.stores({ id: 'p1', token: TOKEN_PLAIN, outboundToken: null });
    expect(
      await h.client.agentPeer.findUnique({ where: { id: 'p1' } }),
    ).toEqual({
      id: 'p1',
      token: TOKEN_PLAIN,
      outboundToken: null,
    });
  });

  it('still writes the hash of a pair credential, which the lookup needs with or without a key', async () => {
    const h = harness(null);
    h.stores(null);

    await h.client.agentPeer.create({
      data: {
        agentId: 'a1',
        peerAgentId: 'a2',
        token: TOKEN_PLAIN,
        cardSnapshot: {},
        cardUrl: 'https://agents.example.com/card.json',
        cardReadAt: new Date(0),
      },
    });

    expect(h.last().args.data.token).toBe(TOKEN_PLAIN);
    expect(h.last().args.data.tokenHash).toBe(sha(TOKEN_PLAIN));
  });

  // A process without a key only ever runs on a database that was never
  // sealed (the start check refuses the other one, by its record), so text
  // of that form is a stored value like any other: what somebody saved
  // must not make its row unreadable.
  it('reads a stored value that only looks sealed exactly as it is stored', async () => {
    const h = harness(null);
    const lookalike = seal(KEY_PLAIN, newKey(), 'LlmCredential.apiKey');
    h.stores({ id: 'c1', apiKey: lookalike });

    const row = await h.client.llmCredential.findUnique({
      where: { id: 'c1' },
    });

    expect(row?.apiKey).toBe(lookalike);
  });
});

describe('the table and the schema', () => {
  it('names only text columns the generated client knows', () => {
    for (const entry of SECRET_COLUMNS) {
      const model = Prisma.dmmf.datamodel.models.find(
        (m) => m.name === entry.model,
      );
      const field = model?.fields.find((f) => f.name === entry.column);
      expect({
        entry: `${entry.model}.${entry.column}`,
        type: field?.type,
      }).toEqual({
        entry: `${entry.model}.${entry.column}`,
        type: 'String',
      });
    }
  });

  it('refuses to be built on a column the schema does not have', () => {
    expect(() =>
      secretColumnsExtension({
        key: null,
        columns: [
          { model: 'LlmCredential', column: 'noSuchColumn', kind: 'x' },
        ],
      }),
    ).toThrow(/LlmCredential\.noSuchColumn/);
  });
});

describe('PrismaService', () => {
  const held = process.env.RANCH_SECRETS_KEY;
  afterEach(() => {
    if (held === undefined) delete process.env.RANCH_SECRETS_KEY;
    else process.env.RANCH_SECRETS_KEY = held;
  });

  function serviceWithFakeDatabase() {
    const calls: ICall[] = [];
    let answer: unknown = null;
    const service = new PrismaService();
    const client = service.$extends({
      query: {
        $allModels: {
          // eslint-disable-next-line @typescript-eslint/require-await
          async $allOperations({ model, operation, args }) {
            calls.push({ model, operation, args });
            return answer as never;
          },
        },
      },
    });
    return {
      service,
      client,
      calls,
      stores: (value: unknown) => {
        answer = value;
      },
    };
  }

  it('is the sealed client when a key is set: what it writes is sealed and what it reads is opened', async () => {
    const bytes = randomBytes(32);
    process.env.RANCH_SECRETS_KEY = bytes.toString('base64');
    const h = serviceWithFakeDatabase();
    h.stores({ id: 'c1', apiKey: null });

    await h.client.llmCredential.create({
      data: { provider: 'anthropic', model: 'made-up-1', apiKey: KEY_PLAIN },
    });
    const written = h.calls[0].args.data.apiKey;
    expect(open(written, { version: 1, bytes }, 'LlmCredential.apiKey')).toBe(
      KEY_PLAIN,
    );

    h.stores({ id: 'c1', apiKey: written });
    const row = await h.client.llmCredential.findUnique({
      where: { id: 'c1' },
    });
    expect(row?.apiKey).toBe(KEY_PLAIN);
  });

  it('writes as before when no key is set', async () => {
    delete process.env.RANCH_SECRETS_KEY;
    const h = serviceWithFakeDatabase();
    h.stores(null);

    await h.client.llmCredential.create({
      data: { provider: 'anthropic', model: 'made-up-1', apiKey: KEY_PLAIN },
    });

    expect(h.calls[0].args.data.apiKey).toBe(KEY_PLAIN);
  });

  it('keeps its lifecycle hooks, its models, its transactions and its raw queries', () => {
    delete process.env.RANCH_SECRETS_KEY;
    const service = new PrismaService();

    expect(typeof service.onModuleInit).toBe('function');
    expect(typeof service.onModuleDestroy).toBe('function');
    expect(typeof service.$connect).toBe('function');
    expect(typeof service.$disconnect).toBe('function');
    expect(typeof service.$transaction).toBe('function');
    expect(typeof service.$queryRaw).toBe('function');
    expect(typeof service.$executeRaw).toBe('function');
    expect(typeof service.setting.findMany).toBe('function');
    expect(typeof service.agentPeer.findUnique).toBe('function');
  });

  it('runs its closing hook against the client it is', async () => {
    delete process.env.RANCH_SECRETS_KEY;
    const service = new PrismaService();
    // Nothing was connected, so this only has to reach the client and return.
    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });
});

// ── What arrives through the client is always sealed, and a sealed value
//    belongs to its row (review of RANCH-79, K3) ────────────────────────

describe('secretColumnsExtension, what a caller gives it', () => {
  it('seals text that already has the sealed form like any other text: it is not trusted to be an envelope of this row', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores(null);
    // An envelope this very key made for this very column, as somebody who
    // read the database could paste it into a form.
    await h.client.llmCredential.create({
      data: { provider: 'anthropic', model: 'made-up-1', apiKey: KEY_PLAIN },
    });
    const pasted: string = h.last().args.data.apiKey;

    await h.client.llmCredential.update({
      where: { id: 'c2' },
      data: { apiKey: pasted },
    });
    const stored: string = h.last().args.data.apiKey;

    expect(stored).not.toBe(pasted);
    h.stores({ id: 'c2', apiKey: stored });
    const row = await h.client.llmCredential.findUnique({
      where: { id: 'c2' },
    });
    // It reads back as the text that was given, not as the secret inside it.
    expect(row?.apiKey).toBe(pasted);
  });

  it('with no key, refuses text in the sealed form as a bad request that says why', async () => {
    const h = harness(null);
    const sealed = seal('x', newKey(), 'Setting.value');

    const failure = await h.client.setting
      .create({ data: { group: 'g', name: 'n', value: sealed } })
      .then(
        () => null,
        (err: Error) => err,
      );

    expect(failure).toBeInstanceOf(HttpException);
    expect((failure as HttpException).getStatus()).toBe(400);
    expect(failure?.message).toContain('enc:v');
    expect(failure?.message).not.toContain(sealed);
    expect(h.calls).toHaveLength(0);
  });

  it('with no key, refuses any text that begins with the sealed prefix, whatever follows it', async () => {
    const h = harness(null);

    for (const value of ['enc:v1:hello', 'enc:v', 'enc:v9999:']) {
      const failure = await h.client.llmCredential
        .update({ where: { id: 'c1' }, data: { apiKey: value } })
        .then(
          () => null,
          (err: Error) => err,
        );
      expect(failure).toBeInstanceOf(HttpException);
      expect((failure as HttpException).getStatus()).toBe(400);
    }
    expect(h.calls).toHaveLength(0);

    // The prefix elsewhere in a value is nothing special.
    h.stores(null);
    await h.client.llmCredential.update({
      where: { id: 'c1' },
      data: { apiKey: 'my enc:v1:hello' },
    });
    expect(h.last().args.data.apiKey).toBe('my enc:v1:hello');
  });
});

describe('secretColumnsExtension, a sealed value belongs to its row', () => {
  async function storedBy(
    h: ReturnType<typeof harness>,
    write: () => Promise<unknown>,
    pick: (args: any) => string,
  ): Promise<string> {
    h.stores(null);
    await write();
    return pick(h.last().args);
  }
  const refused = (read: Promise<unknown>) =>
    read.then(
      () => null,
      (err: Error) => err,
    );

  it("does not open a setting's value in another setting's row", async () => {
    const key = newKey();
    const h = harness(key);
    const sealed = await storedBy(
      h,
      () =>
        h.client.setting.upsert({
          where: { group_name: { group: 'integrations', name: 'github_pat' } },
          create: {
            group: 'integrations',
            name: 'github_pat',
            value: 'ghp_made_up',
          },
          update: { value: 'ghp_made_up' },
        }),
      (args) => args.update.value,
    );

    h.stores({
      id: 's1',
      group: 'integrations',
      name: 'github_pat',
      value: sealed,
    });
    const own = await h.client.setting.findFirst();
    expect(own?.value).toBe('ghp_made_up');

    // The same sealed text, written by hand into a setting the console shows.
    h.stores([
      { id: 's2', group: 'general', name: 'welcome_text', value: sealed },
    ]);
    const failure = await refused(h.client.setting.findMany());
    expect(failure).toBeInstanceOf(SealedValueRefusal);
    expect(failure?.message).not.toContain(sealed);
  });

  it('seals the create half of an upsert and the update half to the same row', async () => {
    const key = newKey();
    const h = harness(key);
    h.stores(null);
    await h.client.setting.upsert({
      where: { group_name: { group: 'g', name: 'n' } },
      create: { group: 'g', name: 'n', value: 'v' },
      update: { value: 'v' },
    });
    const { create, update } = h.last().args;

    for (const sealed of [create.value, update.value]) {
      h.stores({ group: 'g', name: 'n', value: sealed });
      expect((await h.client.setting.findFirst())?.value).toBe('v');
    }
  });

  it("does not open a kept setting's value in the live setting's row, nor the other way", async () => {
    const key = newKey();
    const h = harness(key);
    const pin = await storedBy(
      h,
      () =>
        h.client.assistantSettingPin.create({
          data: { group: 'g', name: 'n', present: true, value: 'approved' },
        }),
      (args) => args.data.value,
    );

    h.stores({ group: 'g', name: 'n', value: pin });
    expect(
      (
        await h.client.assistantSettingPin.findUnique({
          where: { group_name: { group: 'g', name: 'n' } },
        })
      )?.value,
    ).toBe('approved');

    h.stores({ id: 's1', group: 'g', name: 'n', value: pin });
    expect(await refused(h.client.setting.findFirst())).toBeInstanceOf(
      SealedValueRefusal,
    );
  });

  it('binds the notification channel and a sign-in under way to their row', async () => {
    const key = newKey();
    const h = harness(key);
    const token = await storedBy(
      h,
      () =>
        h.client.agentEventDestination.upsert({
          where: { id: 'slack' },
          create: {
            id: 'slack',
            kind: 'bot',
            botToken: 'xoxb-made-up',
            hint: 'e-up',
            updatedBy: 'u1',
          },
          update: { botToken: 'xoxb-made-up' },
        }),
      (args) => args.update.botToken,
    );
    h.stores({ id: 'slack', botToken: token, webhookUrl: null });
    expect(
      (
        await h.client.agentEventDestination.findUnique({
          where: { id: 'slack' },
        })
      )?.botToken,
    ).toBe('xoxb-made-up');
    h.stores({ id: 'other', botToken: token, webhookUrl: null });
    expect(
      await refused(
        h.client.agentEventDestination.findUnique({ where: { id: 'other' } }),
      ),
    ).toBeInstanceOf(SealedValueRefusal);

    const verifier = await storedBy(
      h,
      () =>
        h.client.mcpOauthState.create({
          data: {
            state: 'state-made-up-1',
            mcpServerId: 'm1',
            agentId: 'a1',
            codeVerifier: 'verifier-made-up',
          },
        }),
      (args) => args.data.codeVerifier,
    );
    h.stores({ state: 'state-made-up-1', codeVerifier: verifier });
    expect(
      (
        await h.client.mcpOauthState.findUnique({
          where: { state: 'state-made-up-1' },
        })
      )?.codeVerifier,
    ).toBe('verifier-made-up');
    h.stores({ state: 'state-made-up-2', codeVerifier: verifier });
    const failure = await refused(
      h.client.mcpOauthState.findUnique({
        where: { state: 'state-made-up-2' },
      }),
    );
    expect(failure).toBeInstanceOf(SealedValueRefusal);
    // The state of a sign-in is itself not for a log line.
    expect(failure?.message).not.toContain('state-made-up');
  });

  it('refuses a write that does not say which row the value is for, before anything is written', async () => {
    const h = harness(newKey());
    h.stores({ count: 0 });

    const failures = [
      await refused(
        h.client.setting.updateMany({
          where: { group: 'g' },
          data: { value: 'one-for-all' },
        }),
      ),
      await refused(
        h.client.setting.update({ where: { id: 's1' }, data: { value: 'v' } }),
      ),
      // A new name with the old value left behind: it would no longer open.
      await refused(
        h.client.setting.update({
          where: { group_name: { group: 'g', name: 'n' } },
          data: { name: 'renamed' },
        }),
      ),
    ];

    for (const failure of failures) {
      expect(failure).toBeInstanceOf(SealedValueRefusal);
      expect(failure?.message).toContain('Setting.value');
    }
    expect(h.calls).toHaveLength(0);
  });

  it('refuses to open a value whose row was read without what names it', async () => {
    const key = newKey();
    const h = harness(key);
    const sealed = await storedBy(
      h,
      () =>
        h.client.setting.create({
          data: { group: 'g', name: 'n', value: 'v' },
        }),
      (args) => args.data.value,
    );

    h.stores({ value: sealed });
    const failure = await refused(
      h.client.setting.findFirst({ select: { value: true } }),
    );
    expect(failure).toBeInstanceOf(SealedValueRefusal);
    expect(failure?.message).toMatch(/group.*name/);

    h.stores({ group: 'g', name: 'n', value: sealed });
    expect(
      (
        await h.client.setting.findFirst({
          select: { group: true, name: true, value: true },
        })
      )?.value,
    ).toBe('v');
  });
});
