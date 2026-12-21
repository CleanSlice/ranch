import { ShareVisitorGateway } from './shareVisitor.gateway';

// In-memory Prisma stub, the shape of the one in shareLink.gateway.spec. It
// holds the two unique rules of the table (the proof hash, and one holder
// per conversation of a link), so the races the service reads as P2002 are
// exercised here and not assumed.
function makePrismaStub() {
  const rows: Record<string, any>[] = [];
  const cutover: Record<string, any>[] = [];
  const unique = () =>
    Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });

  const shareVisitor = {
    findUnique: jest.fn(async ({ where }: { where: Record<string, any> }) => {
      if (where.proofHash !== undefined) {
        return rows.find((r) => r.proofHash === where.proofHash) ?? null;
      }
      const key = where.linkId_channel as { linkId: string; channel: string };
      return (
        rows.find(
          (r) => r.linkId === key.linkId && r.channel === key.channel,
        ) ?? null
      );
    }),
    create: jest.fn(async ({ data }: { data: Record<string, any> }) => {
      const clash = rows.some(
        (r) =>
          r.proofHash === data.proofHash ||
          (r.linkId === data.linkId && r.channel === data.channel),
      );
      if (clash) throw unique();
      const at = new Date('2026-12-20T10:00:00.000Z');
      const row = {
        id: `visitor-${rows.length + 1}`,
        createdAt: at,
        lastSeenAt: at,
        ...data,
      };
      rows.push(row);
      return row;
    }),
    update: jest.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, any>;
      }) => {
        if (
          rows.some((r) => r.id !== where.id && r.proofHash === data.proofHash)
        ) {
          throw unique();
        }
        const row = rows.find((r) => r.id === where.id)!;
        if (
          data.channel !== undefined &&
          rows.some(
            (r) =>
              r.id !== row.id &&
              r.linkId === row.linkId &&
              r.channel === data.channel,
          )
        ) {
          throw unique();
        }
        Object.assign(row, data);
        return row;
      },
    ),
    updateMany: jest.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, any>;
      }) => {
        const hit = rows.filter((r) => r.id === where.id);
        for (const row of hit) Object.assign(row, data);
        return { count: hit.length };
      },
    ),
  };

  const shareVisitorCutover = {
    upsert: jest.fn(
      async ({
        where,
        create,
      }: {
        where: { id: number };
        create: { id: number };
      }) => {
        let row = cutover.find((r) => r.id === where.id);
        if (!row) {
          row = { ...create, startedAt: new Date() };
          cutover.push(row);
        }
        return row;
      },
    ),
  };

  return { prisma: { shareVisitor, shareVisitorCutover }, rows, cutover };
}

function newGateway() {
  const stub = makePrismaStub();
  const gw = new ShareVisitorGateway(
    stub.prisma as unknown as ConstructorParameters<
      typeof ShareVisitorGateway
    >[0],
  );
  return { gw, ...stub };
}

const input = {
  linkId: 'link-1',
  proofHash: 'hash-of-a-proof',
  channel: 'share-conversation-1',
  legacy: false,
};

describe('ShareVisitorGateway', () => {
  it('finds a visitor by the hash and by the conversation, and never hands the hash back', async () => {
    const { gw } = newGateway();

    const made = await gw.create(input);

    expect(made).toEqual({
      id: 'visitor-1',
      linkId: 'link-1',
      channel: 'share-conversation-1',
      legacy: false,
      createdAt: '2026-12-20T10:00:00.000Z',
      lastSeenAt: '2026-12-20T10:00:00.000Z',
    });
    expect(await gw.findByProofHash('hash-of-a-proof')).toEqual(made);
    expect(await gw.findByChannel('link-1', 'share-conversation-1')).toEqual(
      made,
    );
    expect(await gw.findByProofHash('another-hash')).toBeNull();
    // The same name under another link is another conversation.
    expect(await gw.findByChannel('link-2', 'share-conversation-1')).toBeNull();
  });

  it('refuses the same proof twice and a second holder of one conversation with P2002', async () => {
    const { gw } = newGateway();
    await gw.create(input);

    await expect(
      gw.create({ ...input, channel: 'share-conversation-2' }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      gw.create({ ...input, proofHash: 'hash-of-another-proof' }),
    ).rejects.toMatchObject({ code: 'P2002' });
    // Another link may have a conversation of the same name.
    await expect(
      gw.create({
        ...input,
        linkId: 'link-2',
        proofHash: 'hash-of-another-proof',
      }),
    ).resolves.toMatchObject({ linkId: 'link-2' });
  });

  it('moves a row to another proof: the old hash matches nothing afterwards', async () => {
    const { gw } = newGateway();
    const made = await gw.create(input);

    const moved = await gw.rekey(made.id, 'hash-of-the-new-proof');

    expect(moved.channel).toBe('share-conversation-1');
    expect(await gw.findByProofHash('hash-of-a-proof')).toBeNull();
    expect(await gw.findByProofHash('hash-of-the-new-proof')).toMatchObject({
      id: made.id,
    });
  });

  it('makes a visitor the holder of an old conversation, and refuses a second holder', async () => {
    const { gw, rows } = newGateway();
    const mine = await gw.create(input);
    const theirs = await gw.create({
      ...input,
      proofHash: 'hash-of-another-proof',
      channel: 'share-conversation-2',
    });

    const claimed = await gw.claim(mine.id, 'share-from-before');

    expect(claimed).toMatchObject({
      id: mine.id,
      channel: 'share-from-before',
      legacy: true,
    });
    // The proof is the same one: only the conversation changed.
    expect(await gw.findByProofHash('hash-of-a-proof')).toMatchObject({
      channel: 'share-from-before',
    });
    await expect(
      gw.claim(theirs.id, 'share-from-before'),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(rows.find((r) => r.id === theirs.id)?.legacy).toBe(false);
  });

  it('notes when a visitor was seen, and a row that is gone is no error', async () => {
    const { gw, rows } = newGateway();
    const made = await gw.create(input);
    const at = new Date('2026-12-21T08:30:00.000Z');

    await gw.touch(made.id, at);
    await expect(gw.touch('gone', at)).resolves.toBeUndefined();

    expect(rows[0].lastSeenAt).toEqual(at);
  });

  it('answers when proofs began from the one row, writing it where there is none', async () => {
    const { gw, cutover, prisma } = newGateway();
    const upsert = prisma.shareVisitorCutover.upsert;

    const first = await gw.proofsSince();
    const second = await gw.proofsSince();

    expect(cutover).toHaveLength(1);
    expect(cutover[0].id).toBe(1);
    expect(second).toEqual(first);
    // Never moved by a later question: the update writes nothing.
    expect(upsert).toHaveBeenLastCalledWith({
      where: { id: 1 },
      create: { id: 1 },
      update: {},
    });
  });
});
