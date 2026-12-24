// The PDF text-map repair: Chrome on macOS writes a radical look-alike (⼒ U+2F12) into the PDF's
// copy / search map where the page shows the real character (力 U+529B). The glyphs drawn are right; only the map is.
import { deflateSync } from 'node:zlib';
import { extractText, getDocumentProxy } from 'unpdf';
import { describe, expect, it } from 'vitest';
import { unifyRadicalText } from '../../src/server/export/pdfText';

/** `<code> <utf-16>` lines of a ToUnicode CMap, in the shape Chrome writes them. */
function toUnicodeCMap(body: string): string {
  return (
    '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo\n<<  /Registry (Adobe)\n/Ordering (UCS)\n/Supplement 0\n>> def\n' +
    '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n' +
    body +
    'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend'
  );
}

/** A one-page PDF with a five-glyph Type 3 font; codes 1..5 are shown and `cmap` says what they copy as. */
function tinyPdf(cmap: string, opts: { compress?: boolean } = {}): Buffer {
  const stream = (dict: string, data: Buffer) => Buffer.concat([Buffer.from(`<<${dict}/Length ${data.length}>> stream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')]);
  const cmapBytes = opts.compress === false ? Buffer.from(cmap, 'latin1') : deflateSync(Buffer.from(cmap, 'latin1'));
  const objects: Buffer[] = [
    Buffer.from('<</Type /Catalog /Pages 2 0 R>>', 'latin1'),
    Buffer.from('<</Type /Pages /Kids [3 0 R] /Count 1>>', 'latin1'),
    Buffer.from('<</Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources <</Font <</F1 4 0 R>>>> /Contents 7 0 R>>', 'latin1'),
    Buffer.from(
      '<</Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [0.001 0 0 0.001 0 0] ' +
        '/CharProcs <</g1 5 0 R /g2 5 0 R /g3 5 0 R /g4 5 0 R /g5 5 0 R>> ' +
        '/Encoding <</Type /Encoding /Differences [1 /g1 /g2 /g3 /g4 /g5]>> /FirstChar 1 /LastChar 5 /Widths [1000 1000 1000 1000 1000] /ToUnicode 6 0 R>>',
      'latin1',
    ),
    stream('', Buffer.from('1000 0 d0 100 100 800 800 re f', 'latin1')),
    stream(opts.compress === false ? '' : '/Filter /FlateDecode\n', cmapBytes),
    stream('', Buffer.from('BT /F1 12 Tf 10 50 Td <0102030405> Tj ET', 'latin1')),
  ];
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xd3\xeb\xe9\xe1\n', 'latin1')];
  const offsets: number[] = [];
  let at = parts[0].length;
  objects.forEach((body, i) => {
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
    offsets.push(at);
    at += chunk.length;
    parts.push(chunk);
  });
  const xref =
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<</Size ${objects.length + 1}\n/Root 1 0 R>>\nstartxref\n${at}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(parts);
}

async function copiedText(pdf: Buffer): Promise<string> {
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  const { text } = await extractText(doc, { mergePages: true });
  return text.replace(/\s+/g, '');
}

// 01 → ⼒ (Kangxi radical "power"), 02..03 → ⽂⽃ as one range, 04 → ⻓ (radical supplement, C-simplified "long"), 05 → A
const RADICAL_MAP = toUnicodeCMap('3 beginbfchar\n<01> <2F12>\n<04> <2ED3>\n<05> <0041>\nendbfchar\n1 beginbfrange\n<02> <03> <2F42>\nendbfrange\n');

describe('unifyRadicalText', () => {
  it('makes radical look-alikes copy as the characters the page shows', async () => {
    const pdf = tinyPdf(RADICAL_MAP);
    expect(await copiedText(pdf)).toBe('⼒⽂⽃⻓A');

    const fixed = unifyRadicalText(pdf);
    expect(await copiedText(fixed)).toBe('力文斗长A');
  });

  it('adds to the file without touching what Chrome wrote', () => {
    const pdf = tinyPdf(RADICAL_MAP);
    const fixed = unifyRadicalText(pdf);

    expect(fixed.length).toBeGreaterThan(pdf.length);
    expect(fixed.subarray(0, pdf.length).equals(pdf)).toBe(true);
    const tail = fixed.subarray(pdf.length).toString('latin1');
    const oldXref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf.toString('latin1'))?.[1]);
    expect(tail).toMatch(new RegExp(`/Prev ${oldXref}\\b`));
    expect(tail).toMatch(/\/Root 1 0 R/);
    expect(tail).toMatch(/startxref\n\d+\n%%EOF\n$/);
    const newXref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(tail)?.[1]);
    expect(fixed.subarray(newXref, newXref + 5).toString('latin1')).toBe('xref\n');
  });

  it('reads a text map that is not compressed', async () => {
    const fixed = unifyRadicalText(tinyPdf(RADICAL_MAP, { compress: false }));
    expect(await copiedText(fixed)).toBe('力文斗长A');
  });

  it('keeps a radical that the document itself uses', async () => {
    const fixed = unifyRadicalText(tinyPdf(RADICAL_MAP), '部首「⼒」和「力」是两个字符。');
    expect(await copiedText(fixed)).toBe('⼒文斗长A');
  });

  it('returns the same file when there is nothing to repair', () => {
    const clean = tinyPdf(toUnicodeCMap('2 beginbfchar\n<01> <529B>\n<05> <0041>\nendbfchar\n1 beginbfrange\n<02> <04> <6587>\nendbfrange\n'));
    expect(unifyRadicalText(clean)).toBe(clean);
  });

  it('returns the same file when it cannot be read safely', () => {
    const notPdf = Buffer.from('<!doctype html><title>not a pdf</title>', 'utf8');
    expect(unifyRadicalText(notPdf)).toBe(notPdf);

    const pdf = tinyPdf(RADICAL_MAP);
    const truncated = pdf.subarray(0, pdf.length - 40);
    expect(unifyRadicalText(truncated)).toBe(truncated);

    // a map in a shape this code does not know (array targets) is left alone
    const arrays = tinyPdf(toUnicodeCMap('1 beginbfrange\n<01> <02> [<2F12> <2F42>]\nendbfrange\n'));
    expect(unifyRadicalText(arrays)).toBe(arrays);
  });
});
