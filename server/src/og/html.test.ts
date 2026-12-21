/** Head tags for link previews: escaping and putting them into index.html. */
import { describe, expect, it } from 'vitest';
import { defaultMeta, escapeText, headTags, injectHead, type PageMeta } from './html';
import { withTimeout } from './index';

const page: PageMeta = {
  title: 'alice vs bob',
  tabTitle: 'alice vs bob · Go in Row',
  description: 'Rated 5+3 blitz · Live now · move 12',
  image: '/og/game/abc123/12.png',
  imageAlt: 'The board after move 12 of alice vs bob.',
  path: '/game/abc123',
  type: 'website',
};

describe('escapeText', () => {
  it('escapes markup and quotes', () => {
    expect(escapeText(`"><script>alert('x')</script>&`)).toBe('&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;&amp;');
  });

  it('drops control characters, collapses whitespace and shortens', () => {
    expect(escapeText('a\u0000b\n\n  c\u2028d')).toBe('a b c d');
    expect(escapeText('x'.repeat(50), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});

describe('headTags', () => {
  it('writes the title, description, Open Graph and X card tags with absolute addresses', () => {
    const html = headTags(page, 'https://goinrow.com');
    expect(html).toContain('<title>alice vs bob · Go in Row</title>');
    expect(html).toContain('<meta name="description" content="Rated 5+3 blitz · Live now · move 12" />');
    expect(html).toContain('<meta property="og:site_name" content="Go in Row" />');
    expect(html).toContain('<meta property="og:type" content="website" />');
    expect(html).toContain('<meta property="og:title" content="alice vs bob" />');
    expect(html).toContain('<meta property="og:url" content="https://goinrow.com/game/abc123" />');
    expect(html).toContain('<meta property="og:image" content="https://goinrow.com/og/game/abc123/12.png" />');
    expect(html).toContain('<meta property="og:image:width" content="1200" />');
    expect(html).toContain('<meta property="og:image:height" content="630" />');
    expect(html).toContain('<meta property="og:image:alt" content="The board after move 12 of alice vs bob." />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).not.toContain('profile:username');
  });

  it('escapes the query of picture addresses and never shortens them', () => {
    const query = `moves=${Array(300).fill('G7').join(',')}&ply=2`;
    const html = headTags({ ...page, image: `/og/analysis.png?${query}` }, 'https://goinrow.com');
    expect(html).toContain(`content="https://goinrow.com/og/analysis.png?${query.replace('&', '&amp;')}"`);
  });

  it('adds profile:username to profiles', () => {
    expect(headTags({ ...defaultMeta('/@/alice'), type: 'profile', username: 'alice' }, 'https://x.test')).toContain(
      '<meta property="profile:username" content="alice" />',
    );
  });
});

describe('injectHead', () => {
  const index = [
    '<html><head>',
    '<meta charset="UTF-8" />',
    '<!-- page-meta -->',
    '<title>Go in Row</title>',
    '<meta property="og:title" content="default" />',
    '<!-- /page-meta -->',
    '<script src="/assets/index.js"></script>',
    '</head><body></body></html>',
  ].join('\n');

  it('replaces the defaults between the page-meta comments', () => {
    const out = injectHead(index, '<title>New</title>');
    expect(out).toContain('<title>New</title>');
    expect(out).not.toContain('content="default"');
    expect(out).not.toContain('<title>Go in Row</title>');
    expect(out).toContain('<!-- page-meta -->');
    expect(out).toContain('<!-- /page-meta -->');
    expect(out).toContain('<script src="/assets/index.js"></script>');
    expect(out).toContain('<meta charset="UTF-8" />');
  });

  it('takes the tags literally (no $-patterns)', () => {
    expect(injectHead(index, "<title>$& $' $`</title>")).toContain("<title>$& $' $`</title>");
  });

  it('without the comments, replaces the title and adds the tags before </head>', () => {
    const out = injectHead('<html><head><title>Old</title></head><body></body></html>', '<title>New</title>');
    expect(out).toBe('<html><head><title>New</title>\n  </head><body></body></html>');
  });
});

describe('withTimeout', () => {
  it('gives the value, or null when it takes too long', async () => {
    expect(await withTimeout(Promise.resolve(5), 100)).toBe(5);
    expect(await withTimeout(new Promise(() => undefined), 20)).toBeNull();
    await expect(withTimeout(Promise.reject(new Error('boom')), 100)).rejects.toThrow('boom');
  });
});
