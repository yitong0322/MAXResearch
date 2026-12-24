// Words as they come out of a page: its lines joined to sentences, and found again however they were broken, spelled or
// interrupted. The original has its formulas in LaTeX, the page has them in letters; on a page something else can stand
// in the middle of a sentence (the foot of a column, a table, the stamp of arXiv), and a number can be another one.
import { findMathSpans } from './text';
import type { TextRange } from './types';

const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/;
/** Chinese, Japanese: no spaces between words. */
export const isCjk = (letter: string): boolean => CJK.test(letter);

/** Join two wrapped lines: no space between CJK characters, drop a trailing hyphen in a broken word. */
export function joinLines(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  const last = a[a.length - 1];
  const first = b[0];
  if (last === '-' && /[A-Za-z]/.test(a[a.length - 2] ?? '') && /[a-z]/.test(first)) return a.slice(0, -1) + b;
  if (isCjk(last) || isCjk(first)) return a + b;
  return `${a} ${b}`;
}

/** What stands before and after words, to tell them from the same words elsewhere. */
export interface Around { before?: string; after?: string }

/** A text as it is compared: only its letters and digits, small and without accents, each with where it stands. All the
 * letters of a formula stand where the formula does. */
export interface Letters {
  text: string;
  letters: string;
  starts: number[];
  ends: number[];
  inFormula: boolean[];
}

const bareOf = new Map<string, string>();
/** What a sign is compared by: `ﬁ` is fi, `𝐀` and `Á` are a; what is no letter is nothing. */
function bare(sign: string): string {
  let is = bareOf.get(sign);
  if (is === undefined) {
    is = sign.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]|\p{Lm}/gu, '');
    bareOf.set(sign, is);
  }
  return is;
}
/** The same where words are nothing but signs: those then, as far as a page has them (it has no letter for some). */
const asSign = (sign: string): string => (/[\s\u00AD\uE000-\uF8FF]/.test(sign) ? '' : sign);

const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ',
  nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'π', rho: 'ρ', varrho: 'ρ', sigma: 'σ', varsigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', ell: 'l',
};
const FUNCTION = /^(arc)?(sin|cos|tan|cot|sec|csc)h?$|^(log|ln|lg|exp|max|min|arg|lim|limsup|liminf|sup|inf|det|dim|ker|deg|gcd|hom|Pr)$/;
/** The letters a formula shows. Its other commands only say how something looks. */
const shown = (latex: string): string =>
  latex
    .replace(/\\(begin|end)\{[^}]*\}(\{[^}]*\})?/g, ' ')
    .replace(/\\([A-Za-z]+)/g, (_, name: string) => GREEK[name] ?? GREEK[name.toLowerCase()] ?? (FUNCTION.test(name) ? name : ' '));

export function lettersOf(text: string, of: (sign: string) => string = bare): Letters {
  const out: Letters = { text, letters: '', starts: [], ends: [], inFormula: [] };
  const add = (letters: string, start: number, end: number, inFormula: boolean) => {
    out.letters += letters;
    for (let i = 0; i < letters.length; i++) {
      out.starts.push(start);
      out.ends.push(end);
      out.inFormula.push(inFormula);
    }
  };
  const plain = (from: number, to: number) => {
    for (let at = from; at < to; ) {
      const sign = String.fromCodePoint(text.codePointAt(at)!);
      const letters = of(sign);
      if (letters) add(letters, at, at + sign.length, false);
      else if (out.ends.length && out.ends.at(-1) === at && /\p{M}/u.test(sign)) out.ends[out.ends.length - 1] = at + sign.length; // the accent on it
      at += sign.length;
    }
  };
  let at = 0;
  for (const { start, end } of text.includes('$') ? findMathSpans(text) : []) {
    plain(at, start);
    add([...shown(text.slice(start, end))].map(of).join(''), start, end, true);
    at = end;
  }
  plain(at, text.length);
  return out;
}

/** Where words are, and how sure that is. */
export interface Found {
  ranges: TextRange[];
  /** How many of them are there, of 1. */
  share: number;
  /** How much of what stands around them stands there too, of 1; 1 when nothing is known of that. */
  near: number;
  /** They are the words themselves, and not only the same ones elsewhere: there are many of them, or the same stands
   * around them. */
  isSure: boolean;
}

/** So much of what stands around words is looked at, and so much further where it can be. */
const AROUND = 24;
const FURTHER = 12;
const GRAM = 5;
/** Words with fewer letters are there as they are, or not at all. */
const SHORT = 12;
/** So far ahead words go on being the same after a formula that is written in another way. */
const AHEAD = 120;
/** What goes on far away has to be so long to be the same words. */
const SURE = 12;
const ENOUGH = 0.6;
/** So many letters nobody writes twice; of fewer, so much of what stands around them has to be there. */
const MANY = 24;
const CLOSE = 0.4;

const grams = (letters: string, size: number): string[] => Array.from({ length: Math.max(0, letters.length - size + 1) }, (_, i) => letters.slice(i, i + size));
/** How many of the three letters after one another in `a` are in `b` too. */
const common = (a: string, b: string): number => grams(a, 3).filter((g) => b.includes(g)).length;
/** How many letters two texts begin with that are the same. */
const alike = (a: string, b: string): number => {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n += 1;
  return n;
};
const backwards = (text: string): string => [...text].reverse().join('');

/** Letters `from` of the words that are the same as those `at` a place. */
interface Piece { at: number; from: number; length: number }
const ends = (p: Piece) => ({ at: p.at + p.length, from: p.from + p.length });

/** The pieces in which words stand in a longer text, the most of them that can be had in their order. */
function inPieces(all: string, wanted: string): Piece[][] {
  const places = new Map<string, number[]>();
  grams(all, GRAM).forEach((g, at) => places.set(g, [...(places.get(g) ?? []), at]));
  const pieceAt = (at: number, from: number): Piece => {
    let length = GRAM;
    while (from + length < wanted.length && all[at + length] === wanted[from + length]) length += 1;
    return { at, from, length };
  };
  const next = ({ at, from }: { at: number; from: number }): Piece | null => {
    let [best, worth] = [null as Piece | null, 0];
    for (let j = from; j <= Math.min(wanted.length - GRAM, from + AHEAD); j++) {
      for (const there of places.get(wanted.slice(j, j + GRAM)) ?? []) {
        if (there < at) continue;
        const piece = pieceAt(there, j);
        if (piece.length < SURE && there - at > 2 * (j - from) + 20) continue;
        const is = piece.length - (j - from) / 2 - (there - at) / 100;
        if (is > worth) [best, worth] = [piece, is];
      }
    }
    return best;
  };
  const tried = new Set<number>();
  const chains: Piece[][] = [];
  for (let j = 0; j <= Math.min(wanted.length - GRAM, AHEAD); j++) {
    for (const at of places.get(wanted.slice(j, j + GRAM)) ?? []) {
      if (tried.has(at - j)) continue;
      const chain: Piece[] = [];
      for (let piece: Piece | null = pieceAt(at, j); piece; piece = next(ends(piece))) {
        chain.push(piece);
        tried.add(piece.at - piece.from);
      }
      chains.push(chain);
    }
    if (chains.some((c) => c.reduce((n, p) => n + p.length, 0) >= ENOUGH * wanted.length)) break;
  }
  return chains;
}

/** Signs that stand right beside a place in a text, as many as there are in `like`. */
const isSign = (sign: string | undefined) => !!sign && !/[\s\p{L}\p{N}]/u.test(sign);
const signsIn = (text: string) => [...text].filter(isSign).length;

/** Where words are in texts that follow one another: of several places the one with the same around it, else the first. */
export function findLetters(texts: readonly Letters[], words: string, around: Around = {}): Found | null {
  let of = bare;
  let wanted = lettersOf(words);
  if (!wanted.letters) {
    of = asSign;
    wanted = lettersOf(words, of);
    texts = texts.map((t) => lettersOf(t.text, of));
  }
  if (!wanted.letters) return null;
  const all = texts.map((t) => t.letters).join('');
  const first: number[] = [];
  texts.reduce((sum, t, i) => ((first[i] = sum), sum + t.letters.length), 0);
  const textAt = (letter: number): number => {
    let [from, to] = [0, texts.length - 1];
    while (from < to) {
      const middle = (from + to + 1) >> 1;
      if (first[middle] <= letter) from = middle;
      else to = middle - 1;
    }
    while (!texts[from].letters) from -= 1;
    return from;
  };

  const before = lettersOf(around.before ?? '').letters.slice(-AROUND);
  const after = lettersOf(around.after ?? '').letters.slice(0, AROUND);
  const asked = before.length + after.length;
  /** Whether a letter goes on the word before it. */
  const goesOn = (letter: number): boolean => {
    if (letter >= all.length) return false;
    const t = textAt(letter);
    const i = letter - first[t];
    return i > 0 && texts[t].starts[i] === texts[t].ends[i - 1] && !isCjk(texts[t].letters[i]);
  };
  /** Of what stands around them: what is right beside them here, and what is at least close by. Where nothing is known of
   * that, whole words count, when they are there once. */
  const nearTo = (from: number, to: number): number => {
    if (!asked) return goesOn(from) || goesOn(to) ? 0 : 1;
    const [left, right] = [all.slice(Math.max(0, from - before.length - FURTHER), from), all.slice(to, to + after.length + FURTHER)];
    const beside = alike(backwards(before), backwards(left)) + alike(after, right);
    const close = (common(before, left) + common(after, right)) / Math.max(1, grams(before, 3).length + grams(after, 3).length);
    return (beside / asked + close) / 2;
  };

  const places: Array<{ parts: Array<[from: number, to: number]>; share: number; near: number }> = [];
  for (let at = all.indexOf(wanted.letters); at >= 0; at = all.indexOf(wanted.letters, at + 1)) {
    const to = at + wanted.letters.length;
    places.push({ parts: [[at, to]], share: 1, near: nearTo(at, to) });
  }
  if (!places.length && wanted.letters.length >= SHORT) {
    for (const chain of inPieces(all, wanted.letters)) {
      const said = (from: number, to: number) => wanted.inFormula.slice(from, to).filter((f) => !f).length;
      const share = chain.reduce((n, p) => n + said(p.from, p.from + p.length), 0) / Math.max(1, said(0, wanted.letters.length));
      if (share < ENOUGH) continue;
      const parts: Array<[number, number]> = [];
      chain.forEach((piece, i) => {
        const last = chain[i - 1] && ends(chain[i - 1]);
        // what is between two pieces is the same in another writing, or something else that only stands there
        if (last && piece.at - last.at <= 2 * (piece.from - last.from) + 8) parts.at(-1)![1] = ends(piece).at;
        else parts.push([piece.at, ends(piece).at]);
      });
      widen(parts, chain);
      places.push({ parts, share, near: nearTo(parts[0][0], parts.at(-1)![1]) });
    }
  }
  if (!places.length) return null;
  if (!asked && places.filter((p) => p.near).length > 1) for (const p of places) p.near = Math.min(p.near, CLOSE / 2);
  const best = places.reduce((a, b) => (b.share + b.near > a.share + a.near ? b : a));

  /** A formula at either end of the words that is not letter by letter the same. */
  function widen(parts: Array<[number, number]>, chain: Piece[]): void {
    const isFormula = (letter: number) => letter >= 0 && letter < all.length && texts[textAt(letter)].inFormula[letter - first[textAt(letter)]];
    const head = chain[0].from;
    if (head && (isFormula(parts[0][0] - 1) || wanted.inFormula.slice(0, head).every(Boolean))) parts[0][0] = Math.max(0, parts[0][0] - (isFormula(parts[0][0] - 1) ? 1 : head));
    const end = ends(chain.at(-1)!).from;
    const rest = wanted.letters.length - end;
    const last = parts.at(-1)!;
    if (rest && (isFormula(last[1]) || wanted.inFormula.slice(end).every(Boolean))) last[1] = Math.min(all.length, last[1] + (isFormula(last[1]) ? 1 : rest));
  }

  const ranges = best.parts.flatMap(([from, to], i): TextRange[] => {
    const [a, b] = [textAt(from), textAt(to - 1)];
    let start = texts[a].starts[from - first[a]];
    let end = texts[b].ends[to - 1 - first[b]];
    if (i === 0) for (let n = signsIn(words.slice(0, wanted.starts[0])); n > 0 && isSign(texts[a].text[start - 1]); n--) start -= 1;
    if (i === best.parts.length - 1) for (let n = signsIn(words.slice(wanted.ends.at(-1))); n > 0 && isSign(texts[b].text[end]); n--) end += 1;
    return texts.slice(a, b + 1).flatMap(({ text }, k) => {
      const range = { paragraphIndex: a + k, start: k ? 0 : start, end: a + k === b ? end : text.length };
      return text.slice(range.start, range.end).trim() ? [range] : [];
    });
  });
  return { ranges, share: best.share, near: best.near, isSure: wanted.letters.length >= MANY || best.near >= CLOSE };
}

/** Where words are in texts that follow one another: a range in each text they go over, none where they are not. */
export const findWords = (texts: readonly string[], words: string, around?: Around): TextRange[] => findLetters(texts.map((t) => lettersOf(t)), words, around)?.ranges ?? [];
