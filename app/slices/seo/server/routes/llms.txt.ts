import { buildLlmsTxt } from '../../domain/aiSheet';

// The llmstxt.org index (RANCH-77). Only a published install has one.
export default defineEventHandler((event) => {
  const text = buildLlmsTxt(useRuntimeConfig(event).public.siteUrl);
  if (text === null) {
    throw createError({ statusCode: 404, statusMessage: 'Not Found' });
  }
  setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8');
  return text;
});
