import {strToU8, zipSync} from 'fflate';
import {docxToText, htmlToText} from '../src/ingest/formats';
import {kindOf} from '../src/ingest/extract';

const docx = (body: string) =>
  zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(`<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${body}</w:body></w:document>`),
  });

describe('docx extraction', () => {
  it('extracts paragraphs, headings, entities and tabs', () => {
    const bytes = docx(
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Leave policy</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t xml:space="preserve">Employees get </w:t></w:r><w:r><w:t>24 days &amp; more.</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>A</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>B</w:t></w:r></w:p>',
    );
    expect(docxToText(bytes)).toBe('# Leave policy\nEmployees get 24 days & more.\nA B');
  });
  it('rejects a zip that is not a docx', () => {
    expect(() => docxToText(zipSync({'a.txt': strToU8('x')}))).toThrow(/not a valid/i);
  });
});

describe('html extraction', () => {
  it('drops scripts and styles, keeps headings and lists', () => {
    const t = htmlToText(
      '<html><head><title>x</title><style>p{}</style></head><body><h2>Fees</h2><p>Restocking is 15&nbsp;percent.</p>' +
        '<script>var a=1</script><ul><li>One</li><li>Two</li></ul></body></html>',
    );
    expect(t).toBe('## Fees\n\nRestocking is 15 percent.\n- One\n- Two');
  });
});

describe('kindOf', () => {
  it('recognises the new types', () => {
    expect(kindOf('a.DOCX')).toBe('docx');
    expect(kindOf('page.htm')).toBe('html');
    expect(kindOf('a.xlsx')).toBe('unsupported');
  });
});
