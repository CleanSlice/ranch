import { buildRobotsTxt } from '../../domain/seoHead';

export default defineEventHandler((event) => {
  setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8');
  return buildRobotsTxt(useRuntimeConfig(event).public.siteUrl);
});
