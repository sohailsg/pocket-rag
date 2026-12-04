// Text extraction for DOCX and HTML. Pure TypeScript (fflate for unzipping), unit-testable without a device.
import {strFromU8, unzipSync} from 'fflate';

const ENTITIES: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

/** Visible text of an HTML document; block elements become line breaks, headings become markdown headings. */
export function htmlToText(html: string): string {
  let h = html
    .replace(/<(script|style|head|noscript)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  h = h.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, inner) => `\n\n${'#'.repeat(Number(n))} ${inner.replace(/<[^>]+>/g, '')}\n\n`);
  h = h
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|table|ul|ol|section|article|blockquote)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(h)
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Text of a .docx: paragraphs from word/document.xml; Heading styles become markdown headings. */
export function docxToText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, {filter: f => f.name === 'word/document.xml'});
  const entry = files['word/document.xml'];
  if (!entry) {
    throw new Error('Not a valid .docx (word/document.xml missing)');
  }
  const xml = strFromU8(entry);
  const paras: string[] = [];
  for (const m of xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    const p = m[0];
    const text = [...p.matchAll(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g)]
      .map(t => (t[1] !== undefined ? t[1] : ' '))
      .join('');
    const t = decodeEntities(text).trim();
    if (!t) {
      paras.push('');
      continue;
    }
    const style = /<w:pStyle w:val="([^"]+)"/.exec(p)?.[1] ?? '';
    const lvl = /^Heading(\d)$/i.exec(style)?.[1] ?? (/^Title$/i.test(style) ? '1' : null);
    paras.push(lvl ? `${'#'.repeat(Number(lvl))} ${t}` : t);
  }
  return paras.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
