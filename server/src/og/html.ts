/**
 * The <head> tags of a page: tab title, description and the link-preview
 * tags (Open Graph, X card) that chat apps and social sites read. The server
 * puts them into client/index.html between the page-meta comments.
 */
import { IMAGE_HEIGHT, IMAGE_WIDTH } from './board';

export const SITE_NAME = 'Go in Row';
export const DEFAULT_TITLE = 'Go in Row: Go captures meet five in a row';
export const DEFAULT_DESCRIPTION =
  'A free online board game where Go captures meet five in a row. Play live or correspondence games, analyse, and learn.';
export const DEFAULT_IMAGE = '/og/default.png';
export const DEFAULT_IMAGE_ALT = 'A won game of Go in Row: five black stones in a row on a wooden board.';

/** What a page tells link previews. Paths are made absolute with the site's address. */
export interface PageMeta {
  /** og:title, e.g. "Pebble vs superlemma". */
  title: string;
  /** The tab title, as the app sets it, e.g. "Pebble vs superlemma · Go in Row". */
  tabTitle: string;
  description: string;
  /** Picture path, e.g. /og/game/abc123/47.png. */
  image: string;
  imageAlt: string;
  /** The page's own path (and query). */
  path: string;
  type: 'website' | 'profile';
  /** Profiles: profile:username. */
  username?: string;
}

export function defaultMeta(path: string): PageMeta {
  return {
    title: DEFAULT_TITLE,
    tabTitle: SITE_NAME,
    description: DEFAULT_DESCRIPTION,
    image: DEFAULT_IMAGE,
    imageAlt: DEFAULT_IMAGE_ALT,
    path,
    type: 'website',
  };
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Text for an HTML attribute or element: control characters dropped,
 * whitespace collapsed, cut to `max` characters, and escaped.
 */
export function escapeText(text: string, max = 300): string {
  let t = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > max) t = `${t.slice(0, max - 1).trimEnd()}…`;
  return t.replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

/** `<meta …>` and `<title>` tags for `meta`; `origin` like https://goinrow.com. */
export function headTags(meta: PageMeta, origin: string): string {
  const tag = (attr: 'property' | 'name', key: string, value: string, max = 300) => `<meta ${attr}="${key}" content="${escapeText(value, max)}" />`;
  const url = (key: string, path: string) => tag('property', key, origin + path, Infinity);
  const lines = [
    `<title>${escapeText(meta.tabTitle, 200)}</title>`,
    tag('name', 'description', meta.description),
    tag('property', 'og:site_name', SITE_NAME),
    tag('property', 'og:type', meta.type),
    tag('property', 'og:title', meta.title, 200),
    tag('property', 'og:description', meta.description),
    url('og:url', meta.path),
    url('og:image', meta.image),
    tag('property', 'og:image:type', 'image/png'),
    tag('property', 'og:image:width', String(IMAGE_WIDTH)),
    tag('property', 'og:image:height', String(IMAGE_HEIGHT)),
    tag('property', 'og:image:alt', meta.imageAlt),
    ...(meta.type === 'profile' && meta.username ? [tag('property', 'profile:username', meta.username)] : []),
    tag('name', 'twitter:card', 'summary_large_image'),
    tag('name', 'twitter:image:alt', meta.imageAlt),
  ];
  return lines.join('\n    ');
}

const START = '<!-- page-meta -->';
const END = '<!-- /page-meta -->';

/**
 * Put `head` into index.html in place of the block between the page-meta
 * comments (the defaults). Without the comments, the <title> is replaced
 * and the tags go before </head>.
 */
export function injectHead(html: string, head: string): string {
  const a = html.indexOf(START);
  const b = html.indexOf(END, a);
  if (a >= 0 && b > a) return html.slice(0, a) + START + '\n    ' + head + '\n    ' + html.slice(b);
  const title = /<title>[\s\S]*?<\/title>/i.exec(html);
  const rest = title ? html.slice(0, title.index) + html.slice(title.index + title[0].length) : html;
  const at = rest.search(/<\/head>/i);
  return at < 0 ? rest : rest.slice(0, at) + head + '\n  ' + rest.slice(at);
}
