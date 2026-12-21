import { GrowthChannel } from '#api/data';

/** How a channel reads on the page; the API keeps the codes. */
export const CHANNEL_LABELS: Record<GrowthChannel, string> = {
  [GrowthChannel.HACKER_NEWS]: 'Hacker News',
  [GrowthChannel.REDDIT]: 'Reddit',
  [GrowthChannel.PRODUCT_HUNT]: 'Product Hunt',
  [GrowthChannel.TELEGRAM]: 'Telegram',
  [GrowthChannel.NEWSLETTER]: 'Newsletter',
  [GrowthChannel.ARTICLE]: 'Article',
  [GrowthChannel.RELEASE]: 'Release',
  [GrowthChannel.YOUTUBE]: 'YouTube',
  [GrowthChannel.X_LINKEDIN]: 'X / LinkedIn',
  [GrowthChannel.OTHER]: 'Other',
};

export const CHANNELS = Object.keys(CHANNEL_LABELS) as GrowthChannel[];
