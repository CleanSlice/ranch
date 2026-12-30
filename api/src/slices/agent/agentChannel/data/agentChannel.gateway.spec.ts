import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AgentChannelGateway } from './agentChannel.gateway';
import { AgentChannelMapper } from './agentChannel.mapper';
import { IFileGateway } from '#/agent/file/domain';

const TELEGRAM_PATH = 'data/channels/telegram.json';
const STATUS_PATH = 'data/channels/status.json';
const LEGACY_PATH = 'data/channels.json';

// Tokens of the real shape, made of filler.
const TOKEN = `123456789:${'A'.repeat(35)}`;
const OTHER_TOKEN = `987654321:${'B'.repeat(35)}`;
const LEGACY_TOKEN = `555555555:${'C'.repeat(35)}`;

const NOW = '2026-12-29T10:00:00.000Z';
const EARLIER = '2026-12-01T08:00:00.000Z';

// In-memory IFileGateway stub — only read/save are exercised here.
function makeFilesStub(seed: Record<string, string> = {}) {
  const files: Record<string, string> = { ...seed };
  const stub = {
    read: jest.fn(async (agentId: string, path: string) => {
      const content = files[path];
      if (content === undefined) {
        throw new NotFoundException(`no such file: ${path}`);
      }
      return { path, content };
    }),
    save: jest.fn(async (_agentId: string, path: string, content: string) => {
      files[path] = content;
    }),
  };
  return { stub: stub as unknown as IFileGateway, files, spies: stub };
}

function makeGateway(seed: Record<string, string> = {}) {
  const { stub, files, spies } = makeFilesStub(seed);
  return {
    gateway: new AgentChannelGateway(stub, new AgentChannelMapper()),
    files,
    spies,
  };
}

const saved = (files: Record<string, string>) =>
  JSON.parse(files[TELEGRAM_PATH]) as Record<string, unknown>;

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(NOW) });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('AgentChannelGateway.getForAgent', () => {
  test('per-channel file with credentials wins over legacy', async () => {
    const { gateway } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({
        botToken: TOKEN,
        botName: 'docs_helper_bot',
      }),
      [LEGACY_PATH]: JSON.stringify({ telegram: { botToken: LEGACY_TOKEN } }),
    });

    const channels = await gateway.getForAgent('a1');

    expect(channels).toHaveLength(1);
    expect(channels[0].config.botToken).toBe(TOKEN);
  });

  test('falls back to legacy file when per-channel file is absent', async () => {
    const { gateway } = makeGateway({
      [LEGACY_PATH]: JSON.stringify({
        telegram: { botToken: LEGACY_TOKEN, adminIds: '42' },
      }),
    });

    const channels = await gateway.getForAgent('a1');

    expect(channels).toHaveLength(1);
    expect(channels[0].config.botToken).toBe(LEGACY_TOKEN);
    expect(channels[0].config.adminIds).toBe('42');
  });

  test('tombstoned per-channel file beats a lingering legacy config', async () => {
    const { gateway } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({ removed: true }),
      [LEGACY_PATH]: JSON.stringify({ telegram: { botToken: LEGACY_TOKEN } }),
    });

    expect(await gateway.getForAgent('a1')).toEqual([]);
  });

  test('groups-only per-channel file (env/panel-configured bot) still defers to legacy', async () => {
    const { gateway } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({ groups: { '-100': { id: '-100' } } }),
      [LEGACY_PATH]: JSON.stringify({ telegram: { botToken: LEGACY_TOKEN } }),
    });

    const channels = await gateway.getForAgent('a1');

    expect(channels).toHaveLength(1);
    expect(channels[0].config.botToken).toBe(LEGACY_TOKEN);
  });

  test('nothing configured anywhere → []', async () => {
    const { gateway } = makeGateway();
    expect(await gateway.getForAgent('a1')).toEqual([]);
  });

  test('answers the channel and nothing of a state: the status file is not read', async () => {
    const { gateway, spies } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({ botToken: TOKEN, savedAt: EARLIER }),
      [STATUS_PATH]: JSON.stringify({
        telegram: { connected: true, updatedAt: 1754550000000 },
      }),
    });

    const [telegram] = await gateway.getForAgent('a1');

    expect(telegram).toEqual({
      type: 'telegram',
      config: { botToken: TOKEN, botName: undefined, adminIds: undefined },
    });
    expect(spies.read.mock.calls.map((call) => call[1])).not.toContain(
      STATUS_PATH,
    );
  });

  test('a read writes nothing', async () => {
    const { gateway, spies } = makeGateway({
      [LEGACY_PATH]: JSON.stringify({ telegram: { botToken: LEGACY_TOKEN } }),
    });

    await gateway.getForAgent('a1');
    await gateway.getStored('a1');

    expect(spies.save).not.toHaveBeenCalled();
  });
});

describe('AgentChannelGateway.getStored', () => {
  test('the effective channel of an agent that has only the legacy file', async () => {
    const { gateway } = makeGateway({
      [LEGACY_PATH]: JSON.stringify({
        telegram: {
          botToken: LEGACY_TOKEN,
          botName: 'bakery_bot',
          adminIds: '42',
        },
      }),
    });

    expect(await gateway.getStored('a1')).toEqual({
      telegram: {
        botToken: LEGACY_TOKEN,
        botName: 'bakery_bot',
        adminIds: '42',
      },
    });
  });

  test('a disconnect is what is stored, over a legacy file too', async () => {
    const { gateway } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({
        removed: true,
        adminIds: '42',
        savedAt: EARLIER,
      }),
      [LEGACY_PATH]: JSON.stringify({ telegram: { botToken: LEGACY_TOKEN } }),
    });

    expect(await gateway.getStored('a1')).toEqual({
      telegram: { removed: true, adminIds: '42', savedAt: EARLIER },
    });
  });

  test('nothing stored → {}', async () => {
    const { gateway } = makeGateway();
    expect(await gateway.getStored('a1')).toEqual({});
  });
});

describe('AgentChannelGateway.setForAgent', () => {
  test('writes the per-channel file, preserves runtime-owned groups, clears tombstone, never touches legacy', async () => {
    const { gateway, files, spies } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({
        removed: true,
        groups: { '-100': { id: '-100', title: 'News' } },
      }),
      [LEGACY_PATH]: JSON.stringify({ telegram: { botToken: LEGACY_TOKEN } }),
    });

    const result = await gateway.setForAgent('a1', [
      { type: 'telegram', config: { botToken: TOKEN, botName: 'bakery_bot' } },
    ]);

    expect(saved(files).botToken).toBe(TOKEN);
    expect(saved(files).removed).toBeUndefined();
    expect(saved(files).groups).toEqual({
      '-100': { id: '-100', title: 'News' },
    });
    // legacy stays frozen
    expect(JSON.parse(files[LEGACY_PATH]).telegram.botToken).toBe(LEGACY_TOKEN);
    expect(spies.save).toHaveBeenCalledTimes(1);
    // response mirrors the next GET
    expect(result).toHaveLength(1);
    expect(result[0].config.botToken).toBe(TOKEN);
  });

  test('a new token is stamped with the time it was saved', async () => {
    const { gateway, files } = makeGateway();

    await gateway.setForAgent('a1', [
      { type: 'telegram', config: { botToken: TOKEN, botName: 'bakery_bot' } },
    ]);

    expect(saved(files)).toEqual({
      botToken: TOKEN,
      botName: 'bakery_bot',
      savedAt: NOW,
    });
  });

  test('a replaced token moves the time; the same settings sent again do not', async () => {
    const { gateway, files } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({
        botToken: TOKEN,
        botName: 'bakery_bot',
        adminIds: '42',
        savedAt: EARLIER,
      }),
    });

    await gateway.setForAgent('a1', [{ type: 'telegram', config: {} }]);
    expect(saved(files).savedAt).toBe(EARLIER);

    await gateway.setForAgent('a1', [
      { type: 'telegram', config: { botToken: TOKEN, adminIds: '42' } },
    ]);
    expect(saved(files).savedAt).toBe(EARLIER);

    await gateway.setForAgent('a1', [
      { type: 'telegram', config: { botToken: OTHER_TOKEN } },
    ]);
    expect(saved(files).botToken).toBe(OTHER_TOKEN);
    expect(saved(files).savedAt).toBe(NOW);
  });

  describe('admin chat ids', () => {
    const stored = () => ({
      [TELEGRAM_PATH]: JSON.stringify({
        botToken: TOKEN,
        botName: 'bakery_bot',
        adminIds: '42,43',
        savedAt: EARLIER,
      }),
    });

    test('left out, they stay as stored, and so does the name', async () => {
      const { gateway, files } = makeGateway(stored());

      await gateway.setForAgent('a1', [{ type: 'telegram', config: {} }]);

      expect(saved(files)).toEqual({
        botToken: TOKEN,
        botName: 'bakery_bot',
        adminIds: '42,43',
        savedAt: EARLIER,
      });
    });

    test('a string sets them and moves the time', async () => {
      const { gateway, files } = makeGateway(stored());

      await gateway.setForAgent('a1', [
        { type: 'telegram', config: { adminIds: '7' } },
      ]);

      expect(saved(files).adminIds).toBe('7');
      expect(saved(files).savedAt).toBe(NOW);
    });

    test('an empty string clears them and moves the time', async () => {
      const { gateway, files } = makeGateway(stored());

      const result = await gateway.setForAgent('a1', [
        { type: 'telegram', config: { adminIds: '' } },
      ]);

      expect(saved(files)).not.toHaveProperty('adminIds');
      expect(saved(files).savedAt).toBe(NOW);
      expect(result[0].config.adminIds).toBeUndefined();
    });

    test('a save that leaves them out carries them and the name over from the legacy file', async () => {
      const { gateway, files } = makeGateway({
        [TELEGRAM_PATH]: JSON.stringify({ groups: { '-100': { id: '-100' } } }),
        [LEGACY_PATH]: JSON.stringify({
          telegram: {
            botToken: LEGACY_TOKEN,
            botName: 'bakery_bot',
            adminIds: '42',
          },
        }),
      });

      await gateway.setForAgent('a1', [{ type: 'telegram', config: {} }]);

      // Nothing changed for the running agent, so no time is written.
      expect(saved(files)).toEqual({
        groups: { '-100': { id: '-100' } },
        botToken: LEGACY_TOKEN,
        botName: 'bakery_bot',
        adminIds: '42',
      });
      expect(JSON.parse(files[LEGACY_PATH]).telegram.botToken).toBe(
        LEGACY_TOKEN,
      );
    });

    test('they survive a disconnect and the connect after it', async () => {
      const { gateway, files } = makeGateway(stored());

      await gateway.setForAgent('a1', []);
      await gateway.setForAgent('a1', [
        { type: 'telegram', config: { botToken: OTHER_TOKEN } },
      ]);

      expect(saved(files)).toEqual({
        botToken: OTHER_TOKEN,
        adminIds: '42,43',
        savedAt: NOW,
        forgetBefore: NOW,
      });
    });
  });

  // RANCH-126: the runtime drops the people let in over a messenger before
  // this time. Ranch writes it at a disconnect; the runtime only reads it.
  describe('forgetBefore', () => {
    const LATER = '2026-12-29T12:00:00.000Z';
    const disconnected = () => ({
      [TELEGRAM_PATH]: JSON.stringify({
        removed: true,
        adminIds: '42',
        savedAt: EARLIER,
        forgetBefore: EARLIER,
      }),
    });

    test('a disconnect writes the time of the disconnect beside the tombstone', async () => {
      const { gateway, files } = makeGateway({
        [TELEGRAM_PATH]: JSON.stringify({ botToken: TOKEN, savedAt: EARLIER }),
      });

      await gateway.setForAgent('a1', []);

      expect(saved(files)).toEqual({
        removed: true,
        savedAt: NOW,
        forgetBefore: NOW,
      });
    });

    test('a connect after a disconnect keeps it, and so does every save after that', async () => {
      const { gateway, files } = makeGateway(disconnected());

      await gateway.setForAgent('a1', [
        {
          type: 'telegram',
          config: { botToken: TOKEN, botName: 'bakery_bot' },
        },
      ]);
      expect(saved(files).forgetBefore).toBe(EARLIER);
      expect(saved(files).removed).toBeUndefined();

      jest.setSystemTime(new Date(LATER));
      await gateway.setForAgent('a1', [
        { type: 'telegram', config: { botToken: OTHER_TOKEN, adminIds: '' } },
      ]);
      expect(saved(files)).toEqual({
        botToken: OTHER_TOKEN,
        botName: 'bakery_bot',
        savedAt: LATER,
        forgetBefore: EARLIER,
      });
    });

    test('the next disconnect replaces it with its own time', async () => {
      const { gateway, files } = makeGateway({
        [TELEGRAM_PATH]: JSON.stringify({
          botToken: TOKEN,
          savedAt: EARLIER,
          forgetBefore: EARLIER,
        }),
      });

      await gateway.setForAgent('a1', []);

      expect(saved(files).forgetBefore).toBe(NOW);
    });

    test('a bot connected for the first time has none, and no read answers it', async () => {
      const { gateway, files } = makeGateway();

      await gateway.setForAgent('a1', [
        { type: 'telegram', config: { botToken: TOKEN } },
      ]);
      expect(saved(files)).not.toHaveProperty('forgetBefore');

      await gateway.setForAgent('a1', []);
      await gateway.setForAgent('a1', [
        { type: 'telegram', config: { botToken: TOKEN } },
      ]);
      expect(JSON.stringify(await gateway.getForAgent('a1'))).not.toContain(
        'forgetBefore',
      );
    });
  });

  test('an empty token keeps the stored one', async () => {
    const { gateway, files } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({ botToken: TOKEN }),
    });

    await gateway.setForAgent('a1', [
      { type: 'telegram', config: { botToken: '' } },
    ]);

    expect(saved(files).botToken).toBe(TOKEN);
  });

  test('no token in the request and none stored is refused, and nothing is written', async () => {
    const tombstone = JSON.stringify({ removed: true, adminIds: '42' });
    const { gateway, files, spies } = makeGateway({
      [TELEGRAM_PATH]: tombstone,
    });

    await expect(
      gateway.setForAgent('a1', [{ type: 'telegram', config: {} }]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(spies.save).not.toHaveBeenCalled();
    expect(files[TELEGRAM_PATH]).toBe(tombstone);
  });

  test('omitting a configured channel writes a tombstone instead of deleting: the admin chat ids stay, the times are the disconnect’s, the token, the name and the groups go', async () => {
    const { gateway, files } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({
        botToken: TOKEN,
        botName: 'bakery_bot',
        adminIds: '42',
        savedAt: EARLIER,
        groups: { '-100': { id: '-100' } },
      }),
    });

    const result = await gateway.setForAgent('a1', []);

    expect(saved(files)).toEqual({
      removed: true,
      adminIds: '42',
      savedAt: NOW,
      forgetBefore: NOW,
    });
    expect(result).toEqual([]);
  });

  test('omitting a legacy-configured channel also tombstones the per-channel path, with the legacy admin chat ids', async () => {
    const { gateway, files } = makeGateway({
      [LEGACY_PATH]: JSON.stringify({
        telegram: { botToken: LEGACY_TOKEN, adminIds: '42' },
      }),
    });

    await gateway.setForAgent('a1', []);

    expect(saved(files)).toEqual({
      removed: true,
      adminIds: '42',
      savedAt: NOW,
      forgetBefore: NOW,
    });
    // legacy is read-only — still intact
    expect(JSON.parse(files[LEGACY_PATH]).telegram.botToken).toBe(LEGACY_TOKEN);
  });

  test('a disconnect with no admin chat ids stores none', async () => {
    const { gateway, files } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({ botToken: TOKEN }),
    });

    await gateway.setForAgent('a1', []);

    expect(saved(files)).toEqual({
      removed: true,
      savedAt: NOW,
      forgetBefore: NOW,
    });
  });

  test('clearing when nothing is configured writes nothing', async () => {
    const { gateway, spies } = makeGateway();

    const result = await gateway.setForAgent('a1', []);

    expect(result).toEqual([]);
    expect(spies.save).not.toHaveBeenCalled();
  });

  test('clearing what is already disconnected writes nothing: its time stays', async () => {
    const { gateway, spies } = makeGateway({
      [TELEGRAM_PATH]: JSON.stringify({ removed: true, savedAt: EARLIER }),
    });

    await gateway.setForAgent('a1', []);

    expect(spies.save).not.toHaveBeenCalled();
  });
});
