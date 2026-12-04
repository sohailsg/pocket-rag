import {NativeModules} from 'react-native';
import type {Page} from './chunker';

import {docxToText, htmlToText} from './formats';

export type FileKind = 'txt' | 'md' | 'pdf' | 'docx' | 'html' | 'unsupported';

export function kindOf(fileName: string): FileKind {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (ext === 'txt' || ext === 'text' || ext === 'log' || ext === 'csv') {
    return 'txt';
  }
  if (ext === 'md' || ext === 'markdown') {
    return 'md';
  }
  if (ext === 'pdf') {
    return 'pdf';
  }
  if (ext === 'docx') {
    return 'docx';
  }
  if (ext === 'html' || ext === 'htm') {
    return 'html';
  }
  return 'unsupported';
}

const toPath = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ''));

/** Extract text pages from a local file. PDFs give one entry per page; text files give one page. */
export async function extractPages(localUri: string, fileName: string): Promise<Page[]> {
  const kind = kindOf(fileName);
  const path = toPath(localUri);
  if (kind === 'txt' || kind === 'md') {
    const res = await fetch(localUri);
    const text = await res.text();
    return [{page: null, text}];
  }
  if (kind === 'html') {
    const text = htmlToText(await (await fetch(localUri)).text());
    if (!text) {
      throw new Error('No text found in this HTML file.');
    }
    return [{page: null, text}];
  }
  if (kind === 'docx') {
    const buf = await (await fetch(localUri)).arrayBuffer();
    const text = docxToText(new Uint8Array(buf));
    if (!text) {
      throw new Error('No text found in this Word document.');
    }
    return [{page: null, text}];
  }
  if (kind === 'pdf') {
    const pages: string[] = await NativeModules.PdfText.extract(path);
    const result = pages.map((text, i) => ({page: i + 1, text}));
    const chars = result.reduce((n, p) => n + p.text.trim().length, 0);
    if (chars === 0) {
      throw new Error('No text found in this PDF. It may be a scan; OCR is not added yet.');
    }
    return result;
  }
  throw new Error(`Unsupported file type: ${fileName}`);
}
