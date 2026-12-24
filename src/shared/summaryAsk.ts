// Replies of the chat made into cards (总结成卡片): a message such as 「把最近三次回答总结成
// 两张卡片」 names some replies and how many cards to make of them. Read here, in the words the user wrote, so that
// what is sent to the model is decided before it: the button under a reply says the same in this form.

/** Which replies of the chat, counted from 1, oldest first. */
export type ReplyRange = { kind: 'last' } | { kind: 'lastN'; n: number } | { kind: 'all' } | { kind: 'span'; from: number; to: number };

/** Some replies to make cards of: as many as `count`, or as many as the model thinks right ('some'). */
export interface SummaryAsk {
  range: ReplyRange;
  count: number | 'some';
}

/** Most cards one message makes. */
export const MAX_SUMMARY_CARDS = 8;

const ZH_DIGITS: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const EN_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const NUMBER = '(\\d+|[零一二两三四五六七八九十]+|one|two|three|four|five|six|seven|eight|nine|ten)';

/** 3, 三, 十二, two. */
function numberOf(word: string): number {
  if (/^\d+$/.test(word)) return Number(word);
  const lower = word.toLowerCase();
  if (lower in EN_NUMBERS) return EN_NUMBERS[lower];
  if (word.includes('十')) {
    const [tens, ones] = word.split('十');
    return (tens ? (ZH_DIGITS[tens] ?? 1) : 1) * 10 + (ones ? (ZH_DIGITS[ones] ?? 0) : 0);
  }
  return ZH_DIGITS[word] ?? NaN;
}

const ZH_ASK = /(总结|归纳|概括|整理|做成|变成|生成|写成|提炼).*卡片/;
const EN_ASK = /\b(summari[sz]e|turn|make|condense)\b.*\bcards?\b/i;
/** It is about replies, or says nothing of what (总结成卡片), and not about cards already there (把这几张卡片合并). */
const ZH_REPLIES = /(回复|回答|对话|答复|聊天)/;
const EN_REPLIES = /\b(repl(y|ies)|answers?|conversation|chat)\b/i;

/** What a message asks to make cards of, or null when it asks for something else. */
export function summaryAskOf(text: string): SummaryAsk | null {
  const zh = ZH_ASK.test(text);
  const en = !zh && EN_ASK.test(text);
  if (!zh && !en) return null;
  const aboutReplies = zh ? ZH_REPLIES.test(text) || /^\s*(请|帮我)?\s*(总结|归纳|概括|整理|做成|变成|生成|写成|提炼)成?(一张|几张|多张)?卡片/.test(text) : EN_REPLIES.test(text);
  if (!aboutReplies) return null;
  const range = rangeOf(text);
  return { range, count: countOf(text, range) };
}

function rangeOf(text: string): ReplyRange {
  const span =
    new RegExp(`第\\s*${NUMBER}\\s*(?:个|次|段|条)?\\s*(?:到|至|-|~|—|－)\\s*第?\\s*${NUMBER}`).exec(text) ??
    new RegExp(`\\b(?:repl(?:y|ies)|answers?)\\s+${NUMBER}\\s*(?:-|to|–|—)\\s*${NUMBER}\\b`, 'i').exec(text);
  if (span) {
    const [a, b] = [numberOf(span[1]), numberOf(span[2])];
    return { kind: 'span', from: Math.min(a, b), to: Math.max(a, b) };
  }
  const one = new RegExp(`第\\s*${NUMBER}\\s*(?:个|次|段|条)`).exec(text) ?? new RegExp(`\\b(?:reply|answer)\\s+(?:#\\s*)?(\\d+)\\b`, 'i').exec(text);
  if (one) {
    const n = numberOf(one[1]);
    return { kind: 'span', from: n, to: n };
  }
  if (/(全部|所有|整个|整段|全体)/.test(text) || /\b(all|whole|entire)\b/i.test(text)) return { kind: 'all' };
  const last =
    new RegExp(`(?:最近|前面|之前|上面|最后|刚才)(?:的)?\\s*${NUMBER}\\s*(?:个|次|段|条)`).exec(text) ??
    new RegExp(`\\b(?:last|previous|past)\\s+${NUMBER}\\b`, 'i').exec(text);
  if (last) {
    const n = numberOf(last[1]);
    if (n > 1) return { kind: 'lastN', n };
  }
  return { kind: 'last' };
}

function countOf(text: string, range: ReplyRange): number | 'some' {
  const asked = new RegExp(`${NUMBER}\\s*张\\s*卡片`).exec(text) ?? new RegExp(`\\b${NUMBER}\\s+cards\\b`, 'i').exec(text);
  if (asked) {
    const n = numberOf(asked[1]);
    if (Number.isFinite(n)) return Math.min(MAX_SUMMARY_CARDS, Math.max(1, n));
  }
  if (/(几张|多张|若干|一些)/.test(text) || /\b(several|some|a few|multiple)\s+cards\b/i.test(text)) return 'some';
  if (/(一张卡片|a card|one card)/i.test(text)) return 1;
  const one = range.kind === 'last' || (range.kind === 'span' && range.from === range.to);
  return one ? 1 : 'some';
}

/** The replies a range names among the turns of the chat, oldest first. */
export function repliesIn<T>(turns: readonly T[], range: ReplyRange): T[] {
  switch (range.kind) {
    case 'last':
      return turns.slice(-1);
    case 'lastN':
      return turns.slice(-range.n);
    case 'all':
      return [...turns];
    case 'span':
      return turns.slice(Math.max(0, range.from - 1), range.to);
  }
}
