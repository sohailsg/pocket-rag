// Images inside Markdown: find ![alt](src), read their text with OCR, and put that text in place of the picture.
// Pure logic with injected OCR functions so it can be unit-tested.

export type MdImage = {full: string; alt: string; src: string};

const IMG_RE = /!\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\s*\)/g;

export const IMAGE_EXT = /\.(png|jpe?g|webp|bmp|gif)$/i;

export function findImages(md: string): MdImage[] {
  return [...md.matchAll(IMG_RE)].map(m => ({full: m[0], alt: m[1].trim(), src: m[2] ?? m[3]}));
}

export const baseName = (src: string) => decodeURIComponent(src.split(/[?#]/)[0]).split('/').pop()!.toLowerCase();

export const isRemote = (src: string) => /^https?:\/\//i.test(src);

/** base64 payload of a data:image/...;base64,... URI, or null. */
export function dataUriPayload(src: string): string | null {
  const m = src.match(/^data:image\/[a-z0-9.+-]+;base64,(.+)$/i);
  return m ? m[1] : null;
}

const tidy = (t: string) => t.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();

/** What replaces the picture in the text the app indexes. */
export function imageText(alt: string, ocr: string | null, why?: string): string {
  const text = ocr ? tidy(ocr) : '';
  const label = alt ? `Image "${alt}"` : 'Image';
  if (text) {
    return `[${label}. Text in the image: ${text}]`;
  }
  return `[${label}${why ? ` (${why})` : ''}]`;
}

export type OcrDeps = {
  files: Map<string, string>; // lower-case file name -> local path of an image the user picked with the document
  ocrPath: (path: string) => Promise<string>;
  ocrBase64: (b64: string) => Promise<string>;
};

export type ImageReport = {found: number; read: number; missing: string[]};

/** Replace every image reference by its OCR text. Never throws for a single bad image. */
export async function inlineImageText(md: string, deps: OcrDeps): Promise<{text: string; report: ImageReport}> {
  const imgs = findImages(md);
  const report: ImageReport = {found: imgs.length, read: 0, missing: []};
  let out = md;
  const done = new Map<string, string>();
  for (const img of imgs) {
    if (!done.has(img.full)) {
      let rep: string;
      try {
        const b64 = dataUriPayload(img.src);
        if (b64) {
          rep = imageText(img.alt, await deps.ocrBase64(b64));
          report.read++;
        } else if (isRemote(img.src)) {
          rep = imageText(img.alt, null, 'online picture, not available offline');
          report.missing.push(img.src);
        } else {
          const path = deps.files.get(baseName(img.src));
          if (path) {
            rep = imageText(img.alt, await deps.ocrPath(path));
            report.read++;
          } else {
            rep = imageText(img.alt, null, 'picture file was not imported with the document');
            report.missing.push(baseName(img.src));
          }
        }
      } catch {
        rep = imageText(img.alt, null, 'could not be read');
        report.missing.push(img.src.slice(0, 40));
      }
      done.set(img.full, rep);
    }
    out = out.split(img.full).join(done.get(img.full)!);
  }
  return {text: out, report};
}
