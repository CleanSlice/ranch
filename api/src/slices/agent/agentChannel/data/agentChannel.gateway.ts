import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isSecretSet } from '#/setup/writeOnly';
import { IAgentChannelGateway } from '../domain/agentChannel.gateway';
import {
  IAgentChannel,
  IAgentChannelSave,
  IChannelsFile,
  ITelegramFileEntry,
} from '../domain/agentChannel.types';
import { AgentChannelMapper } from './agentChannel.mapper';
import { IFileGateway } from '#/agent/file/domain';
import {
  ANSWER_RULE_PATH,
  type AnswerRuleChoiceTypes,
  chosenRule,
} from '#/agent/agent/domain/answerRule';
import { RUNTIME_ACCESS_PATH } from '#/agent/agent/domain/creatorAccess';

// Source of truth — the runtime's per-channel layout, mutated by its
// channel_* tools and by PUT /agents/:id/channels (read-modify-write so
// neither writer clobbers the other's fields). Keep the paths in sync with
// runtime/src/slices/setup/channel/data/channelFiles.ts.
const TELEGRAM_PATH = 'data/channels/telegram.json';
// Pre-split flat layout — frozen: read-only fallback for agents configured
// before the per-channel convergence. Never written, never deleted.
const LEGACY_CHANNELS_PATH = 'data/channels.json';

@Injectable()
export class AgentChannelGateway extends IAgentChannelGateway {
  constructor(
    private files: IFileGateway,
    private mapper: AgentChannelMapper,
  ) {
    super();
  }

  async getForAgent(agentId: string): Promise<IAgentChannel[]> {
    return this.mapper.fileToArray(await this.readAggregate(agentId));
  }

  async getStored(agentId: string): Promise<IChannelsFile> {
    return this.readAggregate(agentId);
  }

  async setForAgent(
    agentId: string,
    channels: IAgentChannelSave[],
  ): Promise<IAgentChannel[]> {
    const desired = this.mapper.arrayToFile(channels).telegram;
    // What is stored is the effective channel: for an agent configured long
    // ago it comes from the legacy file, and a save carries it over.
    const effective = (await this.readAggregate(agentId)).telegram;
    const connected = effective?.removed ? undefined : effective;
    const savedAt = new Date().toISOString();

    if (desired) {
      // The token is write-only (CLEAN-275): nobody can read it back to
      // resend it, so an empty one keeps what is stored.
      const botToken = isSecretSet(desired.botToken)
        ? desired.botToken
        : connected?.botToken;
      if (!botToken) {
        throw new BadRequestException(
          'A Telegram channel needs a bot token: none is stored for this agent yet.',
        );
      }
      // Left out keeps, a string sets, an empty string clears. The admin
      // chat ids of a disconnected bot are kept for this connect.
      const adminIds = desired.adminIds ?? effective?.adminIds;
      const botName = desired.botName ?? connected?.botName;
      // RMW: keep runtime-owned fields (groups) and keys this version does
      // not know; credentials clear a prior tombstone. `forgetBefore` is
      // kept the same way: a connect after a disconnect must not lose it.
      const current =
        (await this.readJson<ITelegramFileEntry>(agentId, TELEGRAM_PATH)) ?? {};
      const next: ITelegramFileEntry = { ...current, botToken };
      delete next.removed;
      if (botName) next.botName = botName;
      else delete next.botName;
      if (adminIds) next.adminIds = adminIds;
      else delete next.adminIds;
      // The time moves only with what a running agent has to take.
      if (
        botToken !== connected?.botToken ||
        (adminIds || '') !== (effective?.adminIds || '')
      ) {
        next.savedAt = savedAt;
      }
      await this.files.save(agentId, TELEGRAM_PATH, toJson(next));
    } else if (connected?.botToken) {
      // Channel omitted from the exhaustive PUT list — tombstone it (a
      // deleted file would let the runtime's env fallback resurrect it on
      // restart), but only when something is actually configured. The admin
      // chat ids stay for the next connect; the token, the name and the
      // runtime's groups go. The people let in over this messenger until
      // now go too: the runtime forgets them by `forgetBefore` (RANCH-126).
      const tombstone: ITelegramFileEntry = {
        removed: true,
        savedAt,
        forgetBefore: savedAt,
      };
      if (connected.adminIds) tombstone.adminIds = connected.adminIds;
      await this.files.save(agentId, TELEGRAM_PATH, toJson(tombstone));
    }

    // Re-derive so the response mirrors what the next GET will return.
    return this.getForAgent(agentId);
  }

  async getChosenRule(agentId: string): Promise<AnswerRuleChoiceTypes | null> {
    return chosenRule(await this.readText(agentId, ANSWER_RULE_PATH));
  }

  async setChosenRule(
    agentId: string,
    rule: AnswerRuleChoiceTypes,
  ): Promise<void> {
    await this.files.save(
      agentId,
      ANSWER_RULE_PATH,
      toJson({ rule, chosenAt: new Date().toISOString() }),
    );
  }

  async getAccessStore(agentId: string): Promise<string | null> {
    return this.readText(agentId, RUNTIME_ACCESS_PATH);
  }

  /**
   * Effective config per type: the per-channel file is authoritative when it
   * carries credentials or a tombstone; a groups-only file (bot configured
   * via env/panel while the runtime tracked groups into the new layout)
   * still defers to the frozen legacy file.
   */
  private async readAggregate(agentId: string): Promise<IChannelsFile> {
    const telegram = await this.readJson<ITelegramFileEntry>(
      agentId,
      TELEGRAM_PATH,
    );
    if (telegram && (telegram.botToken || telegram.removed)) {
      return { telegram };
    }
    const legacy = await this.readJson<IChannelsFile>(
      agentId,
      LEGACY_CHANNELS_PATH,
    );
    return legacy ?? {};
  }

  // NotFound is the empty-state path, not an error condition; parse errors
  // and other S3 failures bubble up.
  private async readJson<T extends object>(
    agentId: string,
    path: string,
  ): Promise<T | null> {
    const raw = await this.readText(agentId, path);
    if (!raw?.trim()) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as T;
  }

  private async readText(
    agentId: string,
    path: string,
  ): Promise<string | null> {
    try {
      return (await this.files.read(agentId, path)).content;
    } catch (err) {
      if (err instanceof NotFoundException) return null;
      throw err;
    }
  }
}

function toJson(data: object): string {
  return JSON.stringify(data, null, 2);
}
