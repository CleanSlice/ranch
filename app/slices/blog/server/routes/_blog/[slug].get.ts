import { LANGUAGE_CODES, SOURCE_LOCALE } from '../../../../setup/i18n/locales';
import { findArticle } from '../../../domain/articles';
import { renderArticle } from '../../../domain/render';

/**
 * One article, rendered. Under `/_blog` because an address that starts with an
 * underscore is not a page to the address rules (`setup/i18n`).
 *
 * The slug and the language are matched against their lists before they name a
 * file, so the address never becomes a path.
 */
export default defineEventHandler(async (event) => {
  const article = findArticle(getRouterParam(event, 'slug') ?? '');
  const asked = getQuery(event).lang;
  const language = LANGUAGE_CODES.find((code) => code === asked) ?? SOURCE_LOCALE;
  const markdown =
    article && (await useStorage('assets:blog').getItem(`${article.slug}.${language}.md`));
  if (!markdown) throw createError({ statusCode: 404, statusMessage: 'Not Found' });
  return renderArticle(String(markdown));
});
