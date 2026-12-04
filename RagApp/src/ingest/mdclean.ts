// Tidy raw Markdown before chunking: drop front matter and comments, turn links into their text.
// Fenced code blocks are left exactly as they are.

const FENCED = /(^\s*(?:```|~~~)[\s\S]*?^\s*(?:```|~~~)[^\n]*$)/gm;

export function stripFrontMatter(md: string): string {
  const m = md.match(/^﻿?---\s*\n([\s\S]*?)\n(?:---|\.\.\.)\s*(?:\n|$)/);
  if (!m) {
    return md;
  }
  const title = m[1].match(/^title:\s*["']?(.+?)["']?\s*$/im)?.[1];
  return (title ? `# ${title}\n\n` : '') + md.slice(m[0].length);
}

function cleanProse(t: string): string {
  return t
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(^|[^!])\[([^\]]+)\]\((?:<[^>]*>|[^)\s]*)(?:\s+"[^"]*")?\)/g, '$1$2') // [text](url) -> text
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2') // **bold** -> bold
    .replace(/<\/?(?:details|summary|div|span|br|kbd|sup|sub)[^>]*>/gi, ' ')
    .replace(/[ \t]{2,}/g, ' ');
}

export function cleanMarkdown(md: string): string {
  const text = stripFrontMatter(md.replace(/\r\n?/g, '\n'));
  return text
    .split(FENCED)
    .map((part, i) => (i % 2 === 1 ? part : cleanProse(part)))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
