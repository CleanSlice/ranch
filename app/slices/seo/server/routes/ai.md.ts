import { buildAiSheet } from '../../domain/aiSheet';
import { absoluteUrl, normalizeSiteUrl } from '../../domain/seoHead';

// Ranch in plain Markdown for AI assistants (RANCH-77). Only a published
// install has one, like the sitemap; the home page stays the canonical, so
// search engines do not list this next to it.
export default defineEventHandler((event) => {
  const siteUrl = useRuntimeConfig(event).public.siteUrl;
  const markdown = buildAiSheet(siteUrl);
  if (markdown === null) {
    throw createError({ statusCode: 404, statusMessage: 'Not Found' });
  }
  setResponseHeader(event, 'Content-Type', 'text/markdown; charset=utf-8');
  setResponseHeader(event, 'Link', `<${absoluteUrl(normalizeSiteUrl(siteUrl), '/')}>; rel="canonical"`);
  return markdown;
});
