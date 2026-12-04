import {NativeModules} from 'react-native';
import {keepLocalCopy, pick, types} from '@react-native-documents/picker';
import {chunkPages, type ChunkOptions} from './chunker';
import {extractPages, kindOf} from './extract';
import {cleanMarkdown} from './mdclean';
import {IMAGE_EXT, inlineImageText, type ImageReport} from './mdimages';
import {addDocument, chunksToEmbed, latestDocId, setEmbedding} from '../db/repo';
import type {Embedder} from '../rag/embedder';

export type IngestResult = {fileName: string; chunks: number; pages: number; ms: number; embedMs: number; embedded: number; images?: ImageReport};

/** Let the user pick a file, extract it, chunk it and store the chunks. */
export async function pickAndIngest(
  opts: ChunkOptions,
  embedder?: Embedder | null,
  onProgress?: (done: number, total: number) => void,
): Promise<IngestResult | null> {
  let all;
  try {
    // Several files may be chosen: one document plus, for a Markdown file, the pictures it refers to.
    all = await pick({type: [types.plainText, 'text/markdown', 'text/x-markdown', 'image/*'], allowMultiSelection: true});
  } catch (e: any) {
    if (e?.code === 'OPERATION_CANCELED') {
      return null;
    }
    throw e;
  }
  const isImage = (f: {name?: string | null}) => IMAGE_EXT.test(f.name ?? '');
  const picked = all.find(f => !isImage(f));
  if (!picked) {
    throw new Error('Choose a Markdown (.md) file. Pictures are read only when they belong to it: select them together with the file.');
  }
  const imageFiles = all.filter(isImage);
  const fileName = picked.name ?? 'document';
  const kind = kindOf(fileName);
  if (kind !== 'md') {
    throw new Error(`"${fileName}" is not a Markdown file. This app imports .md files only.`);
  }
  const t0 = Date.now();
  const [copy] = await keepLocalCopy({
    files: [{uri: picked.uri, fileName}],
    destination: 'cachesDirectory',
  });
  if (copy.status !== 'success') {
    throw new Error('Could not read file: ' + copy.copyError);
  }
  let pages = await extractPages(copy.localUri, fileName);
  let images: ImageReport | undefined;
  if (kind === 'md') {
    const files = new Map<string, string>();
    if (imageFiles.length) {
      const copies = await keepLocalCopy({
        files: imageFiles.map(f => ({uri: f.uri, fileName: f.name ?? 'image'})) as [any, ...any[]],
        destination: 'cachesDirectory',
      });
      copies.forEach((c, i) => c.status === 'success' && files.set((imageFiles[i].name ?? '').toLowerCase(), c.localUri.replace(/^file:\/\//, '')));
    }
    const r = await inlineImageText(pages[0].text, {
      files,
      ocrPath: p => NativeModules.Ocr.recognize(p),
      ocrBase64: b => NativeModules.Ocr.recognizeBase64(b),
    });
    pages = [{page: null, text: cleanMarkdown(r.text)}];
    images = r.report;
  }
  const chunks = chunkPages(pages, opts);
  addDocument(fileName, kind, picked.size ?? null, chunks);
  const docId = latestDocId(fileName);
  let embedded = 0;
  const tEmb = Date.now();
  if (embedder?.loaded && docId != null) {
    const todo = chunksToEmbed(docId);
    for (const c of todo) {
      setEmbedding(c.id, await embedder.embed(c.text), embedder.name);
      embedded++;
      onProgress?.(embedded, todo.length);
    }
  }
  return {fileName, chunks: chunks.length, pages: pages.length, ms: Date.now() - t0, embedMs: Date.now() - tEmb, embedded, images};
}
