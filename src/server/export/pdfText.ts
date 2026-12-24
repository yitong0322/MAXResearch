// Repair of the copy / search text in a PDF printed by Chrome.
//
// A CJK font often draws a radical and the everyday character with one glyph (⼒ U+2F12 and 力 U+529B). When Chrome
// writes the PDF's glyph → text map (ToUnicode) it picks the radical, so about one Chinese character in ten copies
// and searches as a look-alike. The page itself is drawn correctly; only the map is wrong.
//
// `unifyRadicalText` rewrites those map entries to the equivalent everyday character. It never changes a byte Chrome
// wrote: the corrected maps are appended as a PDF incremental update. Anything unexpected returns the input as is.
import { deflateSync, inflateSync } from 'node:zlib';

/**
 * CJK Radicals Supplement (U+2E80–U+2EF3) → equivalent unified ideograph, as pairs. Source: the Unicode Character
 * Database property Equivalent_Unified_Ideograph. Kangxi radicals (U+2F00–U+2FD5) and compatibility ideographs
 * (U+F900–U+FAFF) need no table: Unicode normalization maps them.
 */
const SUPPLEMENT_PAIRS =
  '⺁厂⺂乛⺃乚⺄乙⺅亻⺆冂⺇𠘨⺈刀⺉刂⺊卜⺋㔾⺌小⺍小⺎兀⺏尣⺐尢⺑𡯂⺒巳⺓幺⺔彑⺕彐⺖忄⺗心⺘扌⺙攵⺛旡⺜日⺝月⺞歺⺟母⺠民⺡氵⺢氺⺣灬⺤爫⺥爫⺦丬⺧牛⺨犭⺩王⺪𤴔⺫目⺬示⺭礻⺮𥫗⺯糹⺰纟⺱罓⺲罒⺳㓁⺴冗⺵𦉫⺶羊⺷𦍌⺸𦍋⺹耂⺺肀⺻聿⺼肉⺽𦥑⺾艹⺿艹⻀艹⻁虎⻂衤⻃覀⻄西⻅见⻆角⻇𧢲⻈讠⻉贝⻊𧾷⻋车⻌辶⻍辶⻎辶⻏邑⻐钅⻑長⻒镸⻓长⻔门⻕𨸏⻖阝⻗雨⻘青⻙韦⻚页⻛风⻜飞⻝食⻞𩙿⻟飠⻠饣⻡𩠐⻢马⻣骨⻤鬼⻥鱼⻦鸟⻧卤⻨麦⻩黄⻪黾⻫斉⻬齐⻭歯⻮齿⻯竜⻰龙⻱龜⻲亀⻳龟';

const SUPPLEMENT = new Map<string, string>();
{
  const chars = Array.from(SUPPLEMENT_PAIRS);
  for (let i = 0; i + 1 < chars.length; i += 2) SUPPLEMENT.set(chars[i], chars[i + 1]);
}

const LOOKALIKE = /[\u2E80-\u2EF3\u2F00-\u2FD5\uF900-\uFAFF]/;
const LOOKALIKE_ALL = /[\u2E80-\u2EF3\u2F00-\u2FD5\uF900-\uFAFF]/g;

/** The everyday character for a radical or compatibility form; the character itself when there is none. */
export function unifiedCharacter(ch: string): string {
  const fromTable = SUPPLEMENT.get(ch);
  if (fromTable) return fromTable;
  const code = ch.charCodeAt(0);
  if ((code >= 0x2f00 && code <= 0x2fd5) || (code >= 0xf900 && code <= 0xfaff)) return ch.normalize('NFKC');
  return ch;
}

const hexToText = (hex: string): string => {
  let out = '';
  for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  return out;
};

const textToHex = (text: string): string => {
  let out = '';
  for (let i = 0; i < text.length; i++) out += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return out;
};

/**
 * Rewrite one ToUnicode CMap. Returns null when no entry needs a change, or when the map has a shape this code does
 * not handle (then it is left alone).
 */
function repairCMap(cmap: string, keep: Set<string>): string | null {
  const first = cmap.search(/\d+\s+beginbf(?:char|range)/);
  const lastChar = cmap.lastIndexOf('endbfchar');
  const lastRange = cmap.lastIndexOf('endbfrange');
  const end = Math.max(lastChar < 0 ? -1 : lastChar + 'endbfchar'.length, lastRange < 0 ? -1 : lastRange + 'endbfrange'.length);
  if (first < 0 || end <= first) return null;

  const entries: Array<[string, string]> = []; // [code as hex, target as hex]
  let changed = false;
  const target = (hex: string): string | null => {
    if (hex.length === 0 || hex.length % 4 !== 0) return null;
    const text = hexToText(hex);
    if (!LOOKALIKE.test(text)) return hex;
    const fixed = text.replace(LOOKALIKE_ALL, (ch) => (keep.has(ch) ? ch : unifiedCharacter(ch)));
    if (fixed !== text) changed = true;
    return textToHex(fixed);
  };

  const blocks = /(\d+)\s+beginbf(char|range)\s*([\s\S]*?)\s*endbf(char|range)/g;
  let covered = first;
  for (let m = blocks.exec(cmap); m; m = blocks.exec(cmap)) {
    if (m[2] !== m[4]) return null;
    // nothing but whitespace may sit between blocks: otherwise there is something here this code does not know
    if (cmap.slice(covered, m.index).trim()) return null;
    covered = m.index + m[0].length;
    const lines = m[3].split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length !== Number(m[1])) return null;
    for (const line of lines) {
      if (m[2] === 'char') {
        const c = /^<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>$/.exec(line);
        const to = c ? target(c[2]) : null;
        if (!c || to === null) return null;
        entries.push([c[1], to]);
      } else {
        const r = /^<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>$/.exec(line);
        if (!r || r[1].length !== r[2].length || r[3].length % 4 !== 0) return null;
        const lo = parseInt(r[1], 16);
        const hi = parseInt(r[2], 16);
        if (hi < lo || hi - lo > 0xffff) return null;
        // a range counts its targets up in the last UTF-16 unit
        const head = r[3].slice(0, -4);
        const start = parseInt(r[3].slice(-4), 16);
        if (start + (hi - lo) > 0xffff) return null;
        for (let k = 0; k <= hi - lo; k++) {
          const to = target(head + (start + k).toString(16).toUpperCase().padStart(4, '0'));
          if (to === null) return null;
          entries.push([(lo + k).toString(16).toUpperCase().padStart(r[1].length, '0'), to]);
        }
      }
    }
  }
  if (covered !== end || !changed) return null;

  let body = '';
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    body += `${chunk.length} beginbfchar\n${chunk.map(([code, to]) => `<${code}> <${to}>`).join('\n')}\nendbfchar\n`;
  }
  return cmap.slice(0, first) + body.trimEnd() + cmap.slice(end);
}

interface XrefTable {
  offsets: Map<number, number>;
  trailer: string;
  startxref: number;
}

/** The cross-reference table of a PDF that has exactly one, written as plain text (what Chrome produces). */
function readXref(pdf: Buffer, text: string): XrefTable | null {
  const tail = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(text.slice(-64));
  if (!tail) return null;
  const startxref = Number(tail[1]);
  if (!(startxref > 0 && startxref < pdf.length) || text.slice(startxref, startxref + 4) !== 'xref') return null;
  const offsets = new Map<number, number>();
  let at = startxref + 4;
  for (;;) {
    const head = /^\s*(\d+) (\d+)\s*\r?\n/.exec(text.slice(at, at + 40));
    if (!head) break;
    at += head[0].length;
    const firstObject = Number(head[1]);
    const count = Number(head[2]);
    if (at + count * 20 > pdf.length) return null;
    for (let i = 0; i < count; i++) {
      const entry = /^(\d{10}) (\d{5}) ([nf])[ \r][\r\n]$/.exec(text.slice(at + i * 20, at + i * 20 + 20));
      if (!entry) return null;
      if (entry[3] === 'n') offsets.set(firstObject + i, Number(entry[1]));
    }
    at += count * 20;
  }
  const trailer = /^\s*trailer\s*<<([\s\S]*?)>>\s*startxref/.exec(text.slice(at, at + 2048));
  if (!trailer) return null;
  // an older section, a cross-reference stream or encryption: not a file this code should add to
  if (/\/(Prev|XRefStm|Encrypt)\b/.test(trailer[1])) return null;
  return { offsets, trailer: trailer[1], startxref };
}

/** The decoded bytes of a stream object, or null when it is not a plain or Flate-compressed stream. */
function readStream(pdf: Buffer, text: string, objectNumber: number, offset: number): string | null {
  const head = new RegExp(`^${objectNumber} 0 obj\\s*<<([^>]*)>>\\s*stream\\r?\\n`).exec(text.slice(offset, offset + 512));
  if (!head) return null;
  const length = /\/Length\s+(\d+)\b(?!\s+\d+\s+R)/.exec(head[1]);
  if (!length) return null;
  const filter = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(head[1]);
  if (filter && filter[1].replace(/[[\]\s]/g, '') !== '/FlateDecode') return null;
  if (/\/DecodeParms\b/.test(head[1])) return null;
  const start = offset + head[0].length;
  const end = start + Number(length[1]);
  if (end > pdf.length || !/^\s*endstream/.test(text.slice(end, end + 12))) return null;
  const raw = pdf.subarray(start, end);
  return (filter ? inflateSync(raw) : raw).toString('latin1');
}

/**
 * Make radical and compatibility look-alikes in a Chrome-printed PDF copy as the everyday characters the page shows.
 * A look-alike that `sourceText` (what was printed) really contains is kept. Returns `pdf` itself when nothing needs
 * a change or when the file is not laid out the way this code expects.
 */
export function unifyRadicalText(pdf: Buffer, sourceText = ''): Buffer {
  try {
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') return pdf;
    const text = pdf.toString('latin1');
    const xref = readXref(pdf, text);
    if (!xref) return pdf;
    const root = /\/Root\s+\d+\s+\d+\s+R/.exec(xref.trailer)?.[0];
    const size = Number(/\/Size\s+(\d+)/.exec(xref.trailer)?.[1]);
    if (!root || !Number.isInteger(size)) return pdf;
    const info = /\/Info\s+\d+\s+\d+\s+R/.exec(xref.trailer)?.[0];
    const id = /\/ID\s*\[[^\]]*\]/.exec(xref.trailer)?.[0];

    const keep = new Set(sourceText.match(LOOKALIKE_ALL) ?? []);
    const repaired: Array<{ objectNumber: number; data: Buffer }> = [];
    const seen = new Set<number>();
    for (const ref of text.matchAll(/\/ToUnicode\s+(\d+)\s+0\s+R/g)) {
      const objectNumber = Number(ref[1]);
      if (seen.has(objectNumber)) continue;
      seen.add(objectNumber);
      const offset = xref.offsets.get(objectNumber);
      if (offset === undefined) continue;
      const cmap = readStream(pdf, text, objectNumber, offset);
      const fixed = cmap === null ? null : repairCMap(cmap, keep);
      if (fixed !== null) repaired.push({ objectNumber, data: deflateSync(Buffer.from(fixed, 'latin1')) });
    }
    if (!repaired.length) return pdf;

    const parts: Buffer[] = [pdf];
    let at = pdf.length;
    const add = (chunk: Buffer | string) => {
      const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'latin1') : chunk;
      parts.push(bytes);
      at += bytes.length;
    };
    if (pdf[pdf.length - 1] !== 0x0a) add('\n');
    const section: string[] = [];
    for (const { objectNumber, data } of repaired) {
      section.push(`${objectNumber} 1\n${String(at).padStart(10, '0')} 00000 n \n`);
      add(`${objectNumber} 0 obj\n<</Filter /FlateDecode\n/Length ${data.length}>> stream\n`);
      add(data);
      add('\nendstream\nendobj\n');
    }
    const newXref = at;
    add(`xref\n${section.join('')}trailer\n<</Size ${size}\n${root}\n${info ? `${info}\n` : ''}${id ? `${id}\n` : ''}/Prev ${xref.startxref}>>\nstartxref\n${newXref}\n%%EOF\n`);
    return Buffer.concat(parts);
  } catch {
    return pdf;
  }
}
