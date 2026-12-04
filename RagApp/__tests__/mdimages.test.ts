import {baseName, dataUriPayload, findImages, imageText, inlineImageText} from '../src/ingest/mdimages';

const deps = (files: Record<string, string> = {}) => ({
  files: new Map(Object.entries(files)),
  ocrPath: async (p: string) => (p.includes('bad') ? Promise.reject(new Error('x')) : `TEXT of ${p}`),
  ocrBase64: async (b: string) => `B64 ${b.slice(0, 4)}`,
});

describe('markdown images', () => {
  it('finds images with titles and angle brackets', () => {
    const f = findImages('a ![one](a/b.png "t") and ![](<c d.jpg>) end');
    expect(f.map(x => x.src)).toEqual(['a/b.png', 'c d.jpg']);
  });
  it('matches by file name, ignoring folders and case', () => {
    expect(baseName('img/Flow%20Chart.PNG?raw=1')).toBe('flow chart.png');
  });
  it('reads data URIs', () => {
    expect(dataUriPayload('data:image/png;base64,QUJD')).toBe('QUJD');
    expect(dataUriPayload('img/a.png')).toBeNull();
  });
  it('replaces a picked image with its OCR text', async () => {
    const r = await inlineImageText('Before ![chart](img/sales.png) after', deps({'sales.png': '/c/sales.png'}));
    expect(r.text).toBe('Before [Image "chart". Text in the image: TEXT of /c/sales.png] after');
    expect(r.report).toEqual({found: 1, read: 1, missing: []});
  });
  it('is honest about missing, remote and unreadable images', async () => {
    const r = await inlineImageText('![a](gone.png) ![b](https://x.com/y.png) ![c](bad.png)', deps({'bad.png': '/bad.png'}));
    expect(r.text).toContain('not imported with the document');
    expect(r.text).toContain('not available offline');
    expect(r.text).toContain('could not be read');
    expect(r.report.read).toBe(0);
    expect(r.report.missing).toHaveLength(3);
  });
  it('handles base64 images and no images', async () => {
    const r = await inlineImageText('![](data:image/png;base64,QUJDREVG)', deps());
    expect(r.text).toBe('[Image. Text in the image: B64 QUJD]');
    expect((await inlineImageText('plain', deps())).report.found).toBe(0);
    expect(imageText('x', '', 'why')).toBe('[Image "x" (why)]');
  });
});
