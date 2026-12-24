// Replies of the chat made into cards (总结成卡片): which replies a message names, and how many cards it asks for.
import { describe, expect, it } from 'vitest';
import { MAX_SUMMARY_CARDS, repliesIn, summaryAskOf, type SummaryAsk } from '../../src/shared/summaryAsk';

const ask = (text: string) => summaryAskOf(text);

describe('summaryAskOf', () => {
  it('is null for a message that does not ask for cards from replies', () => {
    expect(ask('梯度下降是什么？')).toBeNull();
    expect(ask('给这张卡片加一个例子')).toBeNull();
    expect(ask('把第二节的卡片合并')).toBeNull();
    expect(ask('what is a gradient?')).toBeNull();
  });

  it('the reply before, by default', () => {
    expect(ask('把上一段回复总结成卡片')).toEqual<SummaryAsk>({ range: { kind: 'last' }, count: 1 });
    expect(ask('把刚才的回答做成一张卡片')).toEqual<SummaryAsk>({ range: { kind: 'last' }, count: 1 });
    expect(ask('总结成卡片')).toEqual<SummaryAsk>({ range: { kind: 'last' }, count: 1 });
    expect(ask('Summarize the last reply into a card')).toEqual<SummaryAsk>({ range: { kind: 'last' }, count: 1 });
  });

  it('the last n replies', () => {
    expect(ask('把最近三次回答总结成两张卡片')).toEqual<SummaryAsk>({ range: { kind: 'lastN', n: 3 }, count: 2 });
    expect(ask('把前面 4 个回复整理成卡片')).toEqual<SummaryAsk>({ range: { kind: 'lastN', n: 4 }, count: 'some' });
    expect(ask('turn the last 2 answers into 3 cards')).toEqual<SummaryAsk>({ range: { kind: 'lastN', n: 2 }, count: 3 });
  });

  it('all of them', () => {
    expect(ask('把全部对话总结成卡片')).toEqual<SummaryAsk>({ range: { kind: 'all' }, count: 'some' });
    expect(ask('把所有回答做成 5 张卡片')).toEqual<SummaryAsk>({ range: { kind: 'all' }, count: 5 });
    expect(ask('summarize all replies into cards')).toEqual<SummaryAsk>({ range: { kind: 'all' }, count: 'some' });
  });

  it('replies i to j, and one of them', () => {
    expect(ask('把第2到第4个回答做成卡片')).toEqual<SummaryAsk>({ range: { kind: 'span', from: 2, to: 4 }, count: 'some' });
    expect(ask('把第二至第三段回复总结成一张卡片')).toEqual<SummaryAsk>({ range: { kind: 'span', from: 2, to: 3 }, count: 1 });
    expect(ask('把第 3 个回答总结成卡片')).toEqual<SummaryAsk>({ range: { kind: 'span', from: 3, to: 3 }, count: 1 });
    expect(ask('make replies 4-2 into cards')).toEqual<SummaryAsk>({ range: { kind: 'span', from: 2, to: 4 }, count: 'some' });
    expect(ask('summarize reply 1 into a card')).toEqual<SummaryAsk>({ range: { kind: 'span', from: 1, to: 1 }, count: 1 });
  });

  it('how many cards: a number, several, never more than the most', () => {
    expect(ask('把上一段回复总结成几张卡片')?.count).toBe('some');
    expect(ask('把上一段回复总结成多张卡片')?.count).toBe('some');
    expect(ask('summarize the last reply into several cards')?.count).toBe('some');
    expect(ask('把全部回答总结成 20 张卡片')?.count).toBe(MAX_SUMMARY_CARDS);
    expect(ask('把上一段回复总结成十张卡片')?.count).toBe(MAX_SUMMARY_CARDS);
    expect(ask('把上一段回复总结成0张卡片')?.count).toBe(1);
  });
});

describe('repliesIn', () => {
  const turns = ['a', 'b', 'c', 'd', 'e'];
  it('counts the turns of the chat from 1, oldest first', () => {
    expect(repliesIn(turns, { kind: 'last' })).toEqual(['e']);
    expect(repliesIn(turns, { kind: 'lastN', n: 3 })).toEqual(['c', 'd', 'e']);
    expect(repliesIn(turns, { kind: 'lastN', n: 9 })).toEqual(turns);
    expect(repliesIn(turns, { kind: 'all' })).toEqual(turns);
    expect(repliesIn(turns, { kind: 'span', from: 2, to: 4 })).toEqual(['b', 'c', 'd']);
    expect(repliesIn(turns, { kind: 'span', from: 4, to: 9 })).toEqual(['d', 'e']);
    expect(repliesIn(turns, { kind: 'span', from: 7, to: 9 })).toEqual([]);
    expect(repliesIn([], { kind: 'last' })).toEqual([]);
  });
});
