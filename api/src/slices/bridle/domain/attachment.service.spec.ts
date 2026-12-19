import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { BridleAttachmentService } from './attachment.service';
import { IBridleAttachmentGateway } from './attachment.gateway';
import type { IStoreAttachmentInput } from './attachment.gateway';
import { buildLongSheet } from './__fixtures__/buildReferenceWorkbooks';
import {
  BridleAttachmentKinds,
  BridlePartTypes,
  type IBridleStoredAttachment,
} from './bridle.types';
import type { IAttachmentRequester } from './chatIdentity';
import type { ConsoleReachService } from './consoleReach.service';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_EXTRACTED_TEXT_CHARS,
  SPREADSHEET_INLINE_BUDGET_CHARS,
  SPREADSHEET_PREVIEW_ROWS_PER_SHEET,
  MAX_MESSAGE_ATTACHMENT_BYTES,
} from './attachment.constants';

/**
 * In-memory attachment store — mirrors the stub style used by the chat slice's
 * gateway specs. Keyed by id so `expand` can read back exactly what `upload`
 * put in, which is the behaviour under test.
 */
class StubGateway extends IBridleAttachmentGateway {
  readonly stored = new Map<string, IBridleStoredAttachment>();
  private seq = 0;

  async store(input: IStoreAttachmentInput): Promise<{ id: string }> {
    const id = `id-${++this.seq}`;
    this.stored.set(id, {
      id,
      name: input.name,
      mimeType: input.mimeType,
      size: input.body.length,
      body: input.body,
      owner: input.owner,
    });
    return { id };
  }

  async fetch(
    _agentId: string,
    attachmentId: string,
  ): Promise<IBridleStoredAttachment | null> {
    return this.stored.get(attachmentId) ?? null;
  }

  /** Seed an object directly, for cases upload() would refuse to create. */
  seed(id: string, attachment: Omit<IBridleStoredAttachment, 'id'>): void {
    this.stored.set(id, { id, ...attachment });
  }
}

const AGENT = 'agent-1';

/** A console session, as `consoleSessionOf` reads it off a person's token. */
const SESSION = { userId: 'user-owner', sid: 'session-1', role: 'Owner' };

/** A console caller who manages the agent: reads any object of it, which is
 *  what the expansion tests below are about. Ownership itself is covered in
 *  its own describe. */
const JWT: IAttachmentRequester = {
  clientId: 'admin',
  kind: 'jwt',
  console: SESSION,
};

/**
 * `manages` stands in for `ConsoleReachService.manages`. Default: a console
 * session manages the agent, nobody else does, which is what the real one
 * answers for a caller with no session.
 */
function makeService(
  manages: (session: unknown, agentId: string) => Promise<boolean> = (
    session,
  ) => Promise.resolve(!!session),
): {
  service: BridleAttachmentService;
  gw: StubGateway;
  manages: jest.Mock;
} {
  const gw = new StubGateway();
  const asked = jest.fn(manages);
  return {
    service: new BridleAttachmentService(gw, {
      manages: asked,
    } as unknown as ConsoleReachService),
    gw,
    manages: asked,
  };
}

describe('BridleAttachmentService — upload validation', () => {
  it('accepts a supported file and reports its kind', async () => {
    const { service } = makeService();
    const result = await service.upload({
      agentId: AGENT,
      name: 'notes.md',
      mimeType: 'text/markdown',
      body: Buffer.from('# hello'),
    });

    expect(result.kind).toBe(BridleAttachmentKinds.Text);
    expect(result.readableByAgent).toBe(true);
    expect(result.size).toBe(7);
    expect(result.url).toContain(`/api/agent/${AGENT}/attachment/`);
  });

  it('flags a non-extractable binary as unreadable by the agent', async () => {
    const { service } = makeService();
    const result = await service.upload({
      agentId: AGENT,
      name: 'deck.pptx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      body: Buffer.from('PK'),
    });

    expect(result.kind).toBe(BridleAttachmentKinds.Binary);
    expect(result.readableByAgent).toBe(false);
  });

  it('marks extractable documents as readable even though their kind is binary', async () => {
    const { service } = makeService();
    const result = await service.upload({
      agentId: AGENT,
      name: 'report.pdf',
      mimeType: 'application/pdf',
      body: Buffer.from('%PDF-1.7'),
    });

    expect(result.kind).toBe(BridleAttachmentKinds.Binary);
    expect(result.readableByAgent).toBe(true);
  });

  it('accepts Office documents as binary references', async () => {
    const { service } = makeService();
    const cases = [
      ['macros.xlsm', 'application/vnd.ms-excel.sheet.macroEnabled.12'],
      [
        'sheet.xlsx',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ],
      [
        'letter.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ],
      ['deck.ppt', 'application/vnd.ms-powerpoint'],
    ] as const;

    for (const [name, mimeType] of cases) {
      const result = await service.upload({
        agentId: AGENT,
        name,
        mimeType,
        body: Buffer.from('PK'),
      });
      expect(result.kind).toBe(BridleAttachmentKinds.Binary);
      expect(result.mimeType).toBe(mimeType);
    }
  });

  it('resolves an Office file by extension when the browser reports a blank type', async () => {
    const { service } = makeService();
    const result = await service.upload({
      agentId: AGENT,
      name: 'quarterly.xlsm',
      mimeType: '',
      body: Buffer.from('PK'),
    });

    expect(result.mimeType).toBe(
      'application/vnd.ms-excel.sheet.macroEnabled.12',
    );
    expect(result.kind).toBe(BridleAttachmentKinds.Binary);
  });

  it('rejects a zero-byte file', async () => {
    const { service } = makeService();
    await expect(
      service.upload({
        agentId: AGENT,
        name: 'empty.txt',
        mimeType: 'text/plain',
        body: Buffer.alloc(0),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a file over the per-file size limit', async () => {
    const { service } = makeService();
    await expect(
      service.upload({
        agentId: AGENT,
        name: 'huge.png',
        mimeType: 'image/png',
        body: Buffer.alloc(MAX_ATTACHMENT_BYTES + 1),
      }),
    ).rejects.toThrow(/larger than/i);
  });

  it('rejects a type that is not on the allow-list', async () => {
    const { service } = makeService();
    await expect(
      service.upload({
        agentId: AGENT,
        name: 'archive.zip',
        mimeType: 'application/zip',
        body: Buffer.from('PK'),
      }),
    ).rejects.toThrow(/not a supported file type/i);
  });

  it('falls back to the extension when the browser reports no MIME type', async () => {
    // Browsers routinely report an empty `type` for .md and .csv; trusting the
    // reported type alone would reject perfectly ordinary files.
    const { service } = makeService();
    const result = await service.upload({
      agentId: AGENT,
      name: 'data.csv',
      mimeType: '',
      body: Buffer.from('a,b\n1,2'),
    });

    expect(result.mimeType).toBe('text/csv');
    expect(result.kind).toBe(BridleAttachmentKinds.Text);
  });

  it('does not widen an unknown reported type into an accepted one', async () => {
    const { service } = makeService();
    await expect(
      service.upload({
        agentId: AGENT,
        name: 'payload.bin',
        mimeType: 'application/x-msdownload',
        body: Buffer.from('MZ'),
      }),
    ).rejects.toThrow(/not a supported file type/i);
  });
});

describe('BridleAttachmentService — text extraction', () => {
  it('inlines a text file so the agent can actually read it', async () => {
    const { service, gw } = makeService();
    gw.seed('t1', {
      name: 'notes.md',
      mimeType: 'text/markdown',
      size: 11,
      body: Buffer.from('# Heading\nx'),
    });

    const out = await service.expand(AGENT, 'What does it say?', ['t1'], JWT);

    expect(out.text).toContain('What does it say?');
    expect(out.text).toContain('[Attached file: notes.md — id: t1]');
    expect(out.text).toContain('# Heading');
  });

  it('truncates over-long text and says so', async () => {
    const { service, gw } = makeService();
    const long = 'a'.repeat(MAX_EXTRACTED_TEXT_CHARS + 500);
    gw.seed('t1', {
      name: 'big.txt',
      mimeType: 'text/plain',
      size: long.length,
      body: Buffer.from(long),
    });

    const out = await service.expand(AGENT, 'summarise', ['t1'], JWT);

    expect(out.text).toContain('characters truncated');
    expect(out.text).toContain('500');
    // The inlined body is capped, but the notice and fences add a little.
    expect(out.text.length).toBeLessThan(MAX_EXTRACTED_TEXT_CHARS + 500);
  });

  it('downgrades a text-typed file whose bytes are not decodable', async () => {
    // A .txt full of binary would otherwise put mojibake in the prompt.
    const { service, gw } = makeService();
    gw.seed('t1', {
      name: 'sneaky.txt',
      mimeType: 'text/plain',
      size: 4,
      body: Buffer.from([0xff, 0xfe, 0xfd, 0xfc]),
    });

    const out = await service.expand(AGENT, 'read this', ['t1'], JWT);

    expect(out.attachments[0].kind).toBe(BridleAttachmentKinds.Binary);
    expect(out.attachments[0].readableByAgent).toBe(false);
    // Downgraded to binary: the model gets the unreadable-file notice, and
    // none of the undecodable bytes reach the prompt as mojibake.
    expect(out.text).toContain('read this');
    expect(out.text).toContain('not readable');
    expect(out.text).not.toContain('�');
  });

  it('downgrades a text-typed file containing NUL bytes', async () => {
    const { service, gw } = makeService();
    gw.seed('t1', {
      name: 'nul.txt',
      mimeType: 'text/plain',
      size: 5,
      body: Buffer.from([0x61, 0x00, 0x62, 0x00, 0x63]),
    });

    const out = await service.expand(AGENT, 'read this', ['t1'], JWT);

    expect(out.attachments[0].kind).toBe(BridleAttachmentKinds.Binary);
    expect(out.text).toContain('read this');
    expect(out.text).toContain('not readable');
    expect(out.text).not.toContain('a b');
  });

  it('preserves non-ASCII text intact', async () => {
    const { service, gw } = makeService();
    const body = Buffer.from('Привет, мир — ok', 'utf8');
    gw.seed('t1', {
      name: 'ru.txt',
      mimeType: 'text/plain',
      size: body.length,
      body,
    });

    const out = await service.expand(AGENT, 'translate', ['t1'], JWT);

    expect(out.text).toContain('Привет, мир — ok');
  });
});

describe('BridleAttachmentService — expansion to parts', () => {
  it('returns the text untouched when there are no attachments', async () => {
    const { service } = makeService();
    const out = await service.expand(AGENT, 'plain message', undefined, JWT);

    expect(out).toEqual({ text: 'plain message', parts: [], attachments: [] });
  });

  it('turns an image into an image part carrying base64', async () => {
    const { service, gw } = makeService();
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    gw.seed('i1', {
      name: 'shot.png',
      mimeType: 'image/png',
      size: bytes.length,
      body: bytes,
    });

    const out = await service.expand(AGENT, 'what is this?', ['i1'], JWT);

    expect(out.parts).toHaveLength(1);
    expect(out.parts[0]).toEqual({
      type: BridlePartTypes.Image,
      base64: bytes.toString('base64'),
      mediaType: 'image/png',
    });
    // Images reach the model as image content, so nothing is inlined.
    expect(out.text).toBe('what is this?');
  });

  it('turns a non-extractable binary into a file part with an unreadable-file notice', async () => {
    const { service, gw } = makeService();
    gw.seed('b1', {
      name: 'deck.pptx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      size: 2,
      body: Buffer.from('PK'),
    });

    const out = await service.expand(AGENT, 'read it', ['b1'], JWT);

    expect(out.parts[0]).toMatchObject({
      type: BridlePartTypes.File,
      name: 'deck.pptx',
    });
    // The runtime drops file parts before the model call, so without this
    // notice the model would never learn the file exists at all.
    expect(out.text).toContain('read it');
    expect(out.text).toContain('deck.pptx');
    expect(out.text).toContain('not readable');
  });

  it('inlines extracted spreadsheet text for an xlsx attachment', async () => {
    const { service, gw } = makeService();
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Totals');
    sheet.addRow(['crop', 'tons']);
    sheet.addRow(['alfalfa', 120]);
    const body = Buffer.from(await workbook.xlsx.writeBuffer());
    gw.seed('x1', {
      name: 'totals.xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: body.length,
      body,
    });

    const out = await service.expand(AGENT, 'что в файле?', ['x1'], JWT);

    expect(out.text).toContain('что в файле?');
    expect(out.text).toContain(
      '[Attached file: totals.xlsx — id: x1] — this is a preview; call query_attachment with this id',
    );
    expect(out.text).toContain('R2: A=alfalfa | B=120');
    expect(out.text).not.toContain('characters truncated');
    expect(out.text).not.toContain('not readable');
    expect(out.attachments[0].readableByAgent).toBe(true);
    // Still a file part on the wire — never raw bytes.
    expect(out.parts[0].type).toBe(BridlePartTypes.File);
  });

  it('inlines a large workbook as a bounded preview that points at the tool', async () => {
    const { service, gw } = makeService();
    const body = await buildLongSheet(5000);
    gw.seed('big', {
      name: 'big.xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: body.length,
      body,
    });

    const out = await service.expand(AGENT, 'сумма?', ['big'], JWT);

    const block = out.text.slice(out.text.indexOf('[Attached file: big.xlsx'));
    expect(block.length).toBeLessThan(SPREADSHEET_INLINE_BUDGET_CHARS);
    expect(block).toContain(
      `rows 1–${SPREADSHEET_PREVIEW_ROWS_PER_SHEET} included · ${5001 - SPREADSHEET_PREVIEW_ROWS_PER_SHEET} rows omitted`,
    );
    expect(block).toContain('call query_attachment with this id');
    expect(block).not.toContain('characters truncated');
  });

  it('falls back to the notice when a document cannot be parsed', async () => {
    const { service, gw } = makeService();
    gw.seed('x1', {
      name: 'broken.xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 7,
      body: Buffer.from('not zip'),
    });

    const out = await service.expand(AGENT, 'open it', ['x1'], JWT);

    expect(out.text).toContain('broken.xlsx');
    expect(out.text).toContain('not readable');
  });

  it('gives an attachment-only binary message a visible text body', async () => {
    const { service, gw } = makeService();
    gw.seed('b1', {
      name: 'haha.xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 2,
      body: Buffer.from('PK'),
    });

    const out = await service.expand(AGENT, '', ['b1'], JWT);

    expect(out.text).toContain('haha.xlsx');
  });

  it('emits a file part AND inlined text for a text attachment', async () => {
    const { service, gw } = makeService();
    gw.seed('t1', {
      name: 'a.txt',
      mimeType: 'text/plain',
      size: 5,
      body: Buffer.from('hello'),
    });

    const out = await service.expand(AGENT, 'hi', ['t1'], JWT);

    expect(out.parts).toHaveLength(1);
    expect(out.parts[0].type).toBe(BridlePartTypes.File);
    expect(out.text).toContain('hello');
  });

  it('preserves the order the ids were given in', async () => {
    const { service, gw } = makeService();
    gw.seed('a', {
      name: 'a.png',
      mimeType: 'image/png',
      size: 1,
      body: Buffer.from([1]),
    });
    gw.seed('b', {
      name: 'b.pdf',
      mimeType: 'application/pdf',
      size: 1,
      body: Buffer.from([2]),
    });

    const out = await service.expand(AGENT, 'x', ['b', 'a'], JWT);

    expect(out.attachments.map((a) => a.name)).toEqual(['b.pdf', 'a.png']);
  });

  it('rejects an id that no longer resolves to an object', async () => {
    const { service } = makeService();
    await expect(service.expand(AGENT, 'x', ['gone'], JWT)).rejects.toThrow(
      /no longer available/i,
    );
  });

  it('rejects more attachments than one message may carry', async () => {
    const { service } = makeService();
    await expect(
      service.expand(AGENT, 'x', ['a', 'b', 'c', 'd', 'e', 'f'], JWT),
    ).rejects.toThrow(/At most/i);
  });

  it('rejects a combined payload over the per-message total', async () => {
    const { service, gw } = makeService();
    const half = Math.ceil(MAX_MESSAGE_ATTACHMENT_BYTES / 2) + 1;
    for (const id of ['a', 'b']) {
      gw.seed(id, {
        name: `${id}.png`,
        mimeType: 'image/png',
        size: half,
        body: Buffer.alloc(half),
      });
    }

    await expect(service.expand(AGENT, 'x', ['a', 'b'], JWT)).rejects.toThrow(
      /total less than/i,
    );
  });
});

describe('BridleAttachmentService — ownership', () => {
  const VISITOR: IAttachmentRequester = {
    clientId: 'share-visitor-7',
    kind: 'share',
  };
  const OTHER_VISITOR: IAttachmentRequester = {
    clientId: 'share-visitor-8',
    kind: 'share',
  };
  const ANON: IAttachmentRequester = { clientId: null, kind: 'anonymous' };

  /** Store one text file owned by `owner`, returning its id. */
  async function seedOwned(
    service: BridleAttachmentService,
    owner?: string,
  ): Promise<string> {
    const { id } = await service.upload({
      agentId: AGENT,
      name: 'notes.md',
      mimeType: 'text/markdown',
      body: Buffer.from('# hello'),
      owner,
    });
    return id;
  }

  it('stamps the uploader onto the stored object', async () => {
    const { service, gw } = makeService();
    const id = await seedOwned(service, VISITOR.clientId!);

    expect(gw.stored.get(id)!.owner).toBe('share-visitor-7');
  });

  it('gives a share visitor back their own file', async () => {
    const { service } = makeService();
    const id = await seedOwned(service, VISITOR.clientId!);

    const stored = await service.fetchFor(AGENT, id, VISITOR);

    expect(stored?.name).toBe('notes.md');
  });

  it("hides another visitor's file behind the same null as a deleted one", async () => {
    // One leaked attachment id plus any live share link for the agent would
    // otherwise serve a stranger's upload.
    const { service } = makeService();
    const id = await seedOwned(service, VISITOR.clientId!);

    await expect(
      service.fetchFor(AGENT, id, OTHER_VISITOR),
    ).resolves.toBeNull();
  });

  it('gives a console session that manages the agent any object of it', async () => {
    // The console's history views read attachments uploaded by anyone.
    const { service, manages } = makeService();
    const id = await seedOwned(service, VISITOR.clientId!);

    const stored = await service.fetchFor(AGENT, id, JWT);

    expect(stored?.name).toBe('notes.md');
    expect(manages).toHaveBeenCalledWith(SESSION, AGENT);
  });

  // A signed token used to read every object of the agent (RANCH-79): the
  // rule was "is a JWT". A file a share visitor attached is the visitor's,
  // and a manager's.
  it.each<[string, IAttachmentRequester]>([
    [
      'another agent’s service token',
      { clientId: 'agent:agent-a', kind: 'jwt' },
    ],
    ['an embed token', { clientId: 'wslid-A1234567', kind: 'jwt' }],
    [
      'an embed token minted with an administrator’s role',
      { clientId: 'kiosk', kind: 'jwt', isAdmin: true },
    ],
  ])('hides a share visitor’s file from %s', async (_name, requester) => {
    const { service } = makeService();
    const id = await seedOwned(service, VISITOR.clientId!);

    await expect(service.fetchFor(AGENT, id, requester)).resolves.toBeNull();
  });

  it('hides it from a console session that does not manage the agent, an Admin’s included', async () => {
    const { service, manages } = makeService(() => Promise.resolve(false));
    const id = await seedOwned(service, VISITOR.clientId!);
    const session = { userId: 'user-1', sid: 'session-2', role: 'Admin' };

    await expect(
      service.fetchFor(AGENT, id, {
        clientId: 'user-1',
        kind: 'jwt',
        isAdmin: true,
        console: session,
      }),
    ).resolves.toBeNull();
    expect(manages).toHaveBeenCalledWith(session, AGENT);
  });

  it('gives a signed caller back what they uploaded themselves, managing or not', async () => {
    const { service, manages } = makeService(() => Promise.resolve(false));
    const own = await seedOwned(service, 'user-1');
    const embedded = await seedOwned(service, 'wslid-A1234567');

    await expect(
      service.fetchFor(AGENT, own, {
        clientId: 'user-1',
        kind: 'jwt',
        console: { userId: 'user-1', sid: 'session-2', role: 'User' },
      }),
    ).resolves.not.toBeNull();
    await expect(
      service.fetchFor(AGENT, embedded, {
        clientId: 'wslid-A1234567',
        kind: 'jwt',
      }),
    ).resolves.not.toBeNull();
    // Their own: nobody had to be asked.
    expect(manages).not.toHaveBeenCalled();
  });

  it('still serves legacy objects that carry no owner to a JWT caller', async () => {
    const { service, gw } = makeService();
    gw.seed('legacy-1', {
      name: 'old.txt',
      mimeType: 'text/plain',
      size: 3,
      body: Buffer.from('old'),
    });

    const stored = await service.fetchFor(AGENT, 'legacy-1', {
      clientId: 'user-1',
      kind: 'jwt',
    });

    expect(stored?.name).toBe('old.txt');
  });

  it('withholds legacy objects from a share visitor', async () => {
    // An absent owner can never equal `share-<visitor>`, so pre-share uploads
    // stay console-only rather than becoming public by omission.
    const { service, gw } = makeService();
    gw.seed('legacy-1', {
      name: 'old.txt',
      mimeType: 'text/plain',
      size: 3,
      body: Buffer.from('old'),
    });

    await expect(
      service.fetchFor(AGENT, 'legacy-1', VISITOR),
    ).resolves.toBeNull();
  });

  it('lets an anonymous caller read only unowned objects', async () => {
    // Exactly the reach a token-less embed visitor had before ownership
    // existed — no more, and not one owned file less.
    const { service, gw } = makeService();
    gw.seed('legacy-1', {
      name: 'old.txt',
      mimeType: 'text/plain',
      size: 3,
      body: Buffer.from('old'),
    });
    const owned = await seedOwned(service, VISITOR.clientId!);

    await expect(
      service.fetchFor(AGENT, 'legacy-1', ANON),
    ).resolves.not.toBeNull();
    await expect(service.fetchFor(AGENT, owned, ANON)).resolves.toBeNull();
  });

  it('refuses an owned object to an anonymous caller even by admin id', async () => {
    // The kind decides, not the string: an anonymous caller carrying the
    // literal id "admin" still reads nothing it does not own.
    const { service } = makeService();
    const id = await seedOwned(service, 'admin');

    await expect(
      service.fetchFor(AGENT, id, { clientId: 'admin', kind: 'anonymous' }),
    ).resolves.toBeNull();
  });

  it('reports a missing object as null for every kind of caller', async () => {
    const { service } = makeService();

    await expect(service.fetchFor(AGENT, 'nope', JWT)).resolves.toBeNull();
    await expect(service.fetchFor(AGENT, 'nope', VISITOR)).resolves.toBeNull();
    await expect(service.fetchFor(AGENT, 'nope', ANON)).resolves.toBeNull();
  });
});

describe('BridleAttachmentService — ownership on message expansion', () => {
  const VISITOR: IAttachmentRequester = {
    clientId: 'share-visitor-7',
    kind: 'share',
  };
  const OTHER_VISITOR: IAttachmentRequester = {
    clientId: 'share-visitor-8',
    kind: 'share',
  };
  const ANON: IAttachmentRequester = { clientId: null, kind: 'anonymous' };

  /**
   * `attachmentIds` on the message routes is a READ, and those routes are
   * unguarded — so pasting a known id into a message must be governed by the
   * same rule the download route enforces, and refused the same way a deleted
   * attachment is.
   */

  function seedOwned(gw: StubGateway, id: string, owner?: string): void {
    gw.seed(id, {
      name: `${id}.md`,
      mimeType: 'text/markdown',
      size: 5,
      body: Buffer.from('hello'),
      owner,
    });
  }

  it('inlines an attachment the share visitor owns', async () => {
    const { service, gw } = makeService();
    seedOwned(gw, 'a1', 'share-visitor-7');

    const out = await service.expand(AGENT, 'read it', ['a1'], VISITOR);

    expect(out.text).toContain('[Attached file: a1.md — id: a1]');
    expect(out.attachments).toHaveLength(1);
  });

  it("refuses another visitor's id exactly like a deleted one", async () => {
    const { service, gw } = makeService();
    seedOwned(gw, 'a1', 'share-visitor-7');

    await expect(
      service.expand(AGENT, 'read it', ['a1'], OTHER_VISITOR),
    ).rejects.toThrow(/no longer available/i);
  });

  it('refuses an owned id to an anonymous sender', async () => {
    const { service, gw } = makeService();
    seedOwned(gw, 'a1', 'admin');

    await expect(
      service.expand(AGENT, 'read it', ['a1'], ANON),
    ).rejects.toThrow(/no longer available/i);
  });

  it('still inlines an unowned legacy attachment for an anonymous sender', async () => {
    const { service, gw } = makeService();
    seedOwned(gw, 'a1');

    const out = await service.expand(AGENT, 'read it', ['a1'], ANON);

    expect(out.attachments).toHaveLength(1);
  });

  it('inlines anything of the agent for a console sender who manages it', async () => {
    const { service, gw } = makeService();
    seedOwned(gw, 'a1', 'share-visitor-7');
    seedOwned(gw, 'a2');

    const out = await service.expand(AGENT, 'read them', ['a1', 'a2'], JWT);

    expect(out.attachments).toHaveLength(2);
  });

  it('refuses a share visitor’s id to a signed sender who does not manage the agent, exactly like a deleted one', async () => {
    // Pasting a known id into a message is a read (RANCH-79): another
    // agent's token must not have the hub inline a visitor's file for it.
    const { service, gw } = makeService();
    seedOwned(gw, 'a1', 'share-visitor-7');

    await expect(
      service.expand(AGENT, 'read it', ['a1'], {
        clientId: 'agent:agent-a',
        kind: 'jwt',
      }),
    ).rejects.toThrow(/no longer available/i);
  });
});
