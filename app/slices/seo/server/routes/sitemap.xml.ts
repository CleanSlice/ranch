import { buildSitemapXml } from '../../domain/seoHead';

// An install with no published address has nothing to list: 404, the same
// answer a site without a sitemap gives.
export default defineEventHandler((event) => {
  const xml = buildSitemapXml(useRuntimeConfig(event).public.siteUrl);
  if (xml === null) {
    throw createError({ statusCode: 404, statusMessage: 'Not Found' });
  }
  setResponseHeader(event, 'Content-Type', 'application/xml; charset=utf-8');
  return xml;
});
