import * as cheerio from 'cheerio';

export const EXCERPT_LENGTH = 300;
export const DESCRIPTION_LENGTH = 8_000;

/**
 * Turn external HTML into plain text. Job descriptions are never rendered as
 * HTML, so nothing from a source can reach the page as markup.
 */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  const $ = cheerio.load(html);
  $('script, style, noscript, iframe, object, template').remove();
  $('br').replaceWith('\n');
  $('p, div, li, h1, h2, h3, h4, h5, h6, tr, ul, ol').each((_, element) => {
    $(element).append('\n');
  });
  return $.root()
    .text()
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function truncate(text: string, length: number): string {
  if (text.length <= length) return text;
  const cut = text.slice(0, length - 1);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > length * 0.6 ? space : undefined).trimEnd()}…`;
}

export const toExcerpt = (text: string): string =>
  truncate(text.replace(/\s+/g, ' ').trim(), EXCERPT_LENGTH);

/** Return the URL only when it is an absolute http(s) address. */
export function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}
