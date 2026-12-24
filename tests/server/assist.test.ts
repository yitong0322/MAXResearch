import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { isMicroCompliant, isWrittenInChinese, shortenMicro, stripUnsupportedNumbers, unsupportedNumbers } from '../../src/server/pipeline/guards';
import { CITATION_CARD_SYSTEM_PROMPT, MICRO_SYSTEM_PROMPT } from '../../src/server/pipeline/prompts';
import { MICRO_EXPLAIN_MAX_CHARS } from '../../src/shared/api';
import { countSentences } from '../../src/shared/text';
import type { CanvasBox, FoldBox, GenerateTextRequest } from '../../src/shared/types';
import {
  FakeModelGateway,
  FakeScholar,
  InMemoryStorageAdapter,
  makeSampleDictionary,
  makeSampleParsedPaper,
  makeSampleReadNext,
  makeSampleSnapshot,
  SAMPLE_IDS,
  SAMPLE_WS_ID,
} from '../helpers';

async function setup(opts: { scholar?: FakeScholar } = {}) {
  const storage = new InMemoryStorageAdapter([makeSampleSnapshot()]);
  await storage.saveParsedPaper(SAMPLE_IDS.source, makeSampleParsedPaper());
  const { entries, links } = makeSampleDictionary();
  for (const e of entries) await storage.upsertDictionaryEntry(e);
  for (const l of links) await storage.linkDictionaryEntry(l);
  await storage.upsertReadNext(makeSampleReadNext());
  const gateway = new FakeModelGateway();
  const app = buildServer({ storage, gateway, scholar: opts.scholar });
  return { storage, gateway, app };
}

const url = (p: string) => `/api/workspaces/${SAMPLE_WS_ID}/assist/${p}`;
const boxIn = async (storage: InMemoryStorageAdapter, id: string) => (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!.boxes.find((b) => b.id === id);
/** The model answers, after the user has changed a block meanwhile. */
const afterAChange = (storage: InMemoryStorageAdapter, id: string, change: (b: CanvasBox) => CanvasBox, answer: string) => async (_: GenerateTextRequest) => {
  await storage.updateBox(SAMPLE_WS_ID, id, change);
  return answer;
};

describe('guards', () => {
  it('shortens over-long micro text into ≤ 80 chars and ≤ 2 sentences', () => {
    const long = `${'这是一个很长的解释'.repeat(6)}。第二句也很长${'很长'.repeat(20)}。第三句。`;
    const s = shortenMicro(long)!;
    expect(isMicroCompliant(s)).toBe(true);
    expect([...s].length).toBeLessThanOrEqual(MICRO_EXPLAIN_MAX_CHARS);
    expect(shortenMicro('第一句。第二句。第三句。')).toBe('第一句。第二句。');
  });

  it('tells Chinese text (English terms allowed) from an answer written in English', () => {
    expect(isWrittenInChinese('ByteNet 是一种一维卷积神经网络。')).toBe(true);
    expect(isWrittenInChinese('FlashAttention 用 tiling 和 recomputation 降低 HBM 读写。')).toBe(true);
    expect(isWrittenInChinese("Citation [1] is Krizhevsky et al.'s 2012 ImageNet paper that launched deep CNNs…")).toBe(false);
    expect(isWrittenInChinese('Transformer 用 Multi-Head Self-Attention 替代 RNN。')).toBe(true);
    expect(isWrittenInChinese('This paper (注意力) introduces the Transformer architecture for sequence transduction tasks.')).toBe(false);
    expect(isWrittenInChinese('')).toBe(false);
  });

  it('flags numbers that are not in the material', () => {
    expect(unsupportedNumbers('提速 7.6 倍，显存降到 20%', 'speedup of 7.6x on GPT-2')).toEqual(['20%']);
    expect(unsupportedNumbers('有 2 点不同', '')).toEqual([]);
    expect(stripUnsupportedNumbers('- 方法不同。\n- 提速 9.9 倍。', 'nothing')).toBe('- 方法不同。');
  });
});

describe('POST assist/micro', () => {
  it('returns a compliant explanation and the verified citation', async () => {
    const scholar = new FakeScholar().known({
      title: 'Training deep nets with sublinear memory cost',
      authors: ['Tianqi Chen'],
      year: 2016,
      venue: null,
      doi: null,
      arxivId: '1604.06174',
      url: null,
      abstract: 'We propose a systematic approach to reduce the memory consumption of deep neural network training.',
    });
    const { app, gateway } = await setup({ scholar });
    gateway.enqueue('它用 recomputation 换显存。这里当作省显存的技巧即可。');
    const res = await app.inject({ method: 'POST', url: url('micro'), payload: { kind: 'citation', referenceIndex: 2, contextText: 'as in [2]' } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.text).toBe('它用 recomputation 换显存。这里当作省显存的技巧即可。');
    expect(body.citation.verificationStatus).toBe('verified');
    expect(gateway.calls[0].system).toBe(MICRO_SYSTEM_PROMPT);
    expect(gateway.calls[0].tier).toBe('fast');
    expect(gateway.calls[0].messages[0].content).toContain('Official abstract (verified)');
  });

  it('retries an over-long answer, then shortens it; never returns non-compliant text', async () => {
    const { app, gateway } = await setup();
    const tooLong = `第一句${'很长'.repeat(30)}。第二句。第三句。`;
    gateway.enqueue(tooLong, tooLong);
    const res = await app.inject({ method: 'POST', url: url('micro'), payload: { kind: 'concept', text: 'tiling', contextText: 'uses tiling' } });
    expect(res.statusCode).toBe(200);
    const { text, citation } = res.json();
    expect(gateway.calls).toHaveLength(2);
    expect([...text].length).toBeLessThanOrEqual(80);
    expect(countSentences(text)).toBeLessThanOrEqual(2);
    expect(citation).toBeNull();
  });

  it('uses the second answer when the retry is compliant', async () => {
    const { app, gateway } = await setup();
    gateway.enqueue('一。二。三。', 'tiling 把矩阵切块。当作分块计算即可。');
    const res = await app.inject({ method: 'POST', url: url('micro'), payload: { kind: 'concept', text: 'tiling', contextText: '' } });
    expect(res.json().text).toBe('tiling 把矩阵切块。当作分块计算即可。');
  });

  it('asks again when the answer comes back in English, and says what was wrong', async () => {
    const { app, gateway } = await setup();
    gateway.enqueue('Citation [1] is the 1988 paper on sorting.', '一种 IO 复杂度分析。这里当作理论背景即可。');
    const res = await app.inject({ method: 'POST', url: url('micro'), payload: { kind: 'citation', referenceIndex: 1, contextText: '[1]' } });
    expect(res.json().text).toBe('一种 IO 复杂度分析。这里当作理论背景即可。');
    expect(gateway.calls).toHaveLength(2);
    const retry = gateway.calls[1].messages[0].content;
    expect(retry).toContain('not in Chinese');
    expect(retry).not.toContain('too long');
  });

  it('never returns an English answer: falls back to the Chinese attempt, or fails so the reader can retry', async () => {
    const tooLong = `第一句${'很长'.repeat(45)}。第二句。第三句。`;
    const first = await setup();
    first.gateway.enqueue(tooLong, 'It is a sorting paper. Treat it as background.');
    const kept = await first.app.inject({ method: 'POST', url: url('micro'), payload: { kind: 'concept', text: 'tiling', contextText: '' } });
    expect(kept.statusCode).toBe(200);
    expect(isWrittenInChinese(kept.json().text)).toBe(true);
    expect(isMicroCompliant(kept.json().text)).toBe(true);

    const second = await setup();
    second.gateway.enqueue('It is a sorting paper.', 'Still a sorting paper.');
    const failed = await second.app.inject({ method: 'POST', url: url('micro'), payload: { kind: 'concept', text: 'tiling', contextText: '' } });
    expect(failed.statusCode).toBe(502);
    expect(failed.json().error.code).toBe('MODEL_ERROR');
  });

  it('keeps an explanation that is Chinese with English terms in it', async () => {
    const { app, gateway } = await setup();
    gateway.enqueue('FlashAttention 用 tiling 和 recomputation 降低 HBM 读写。');
    const res = await app.inject({ method: 'POST', url: url('micro'), payload: { kind: 'concept', text: 'FlashAttention', contextText: '' } });
    expect(res.json().text).toBe('FlashAttention 用 tiling 和 recomputation 降低 HBM 读写。');
    expect(gateway.calls).toHaveLength(1);
  });

  it('offline (no scholar adapter): citation is unverified with reference-list metadata only', async () => {
    const { app, gateway } = await setup();
    gateway.enqueue('一种 IO 复杂度分析。这里当作理论背景即可。');
    const res = await app.inject({ method: 'POST', url: url('micro'), payload: { kind: 'citation', referenceIndex: 1, contextText: '[1]' } });
    const { citation } = res.json();
    expect(citation.verificationStatus).toBe('unverified_context_only');
    expect(citation.matchedBy).toBeNull();
    expect(citation.meta.title).toBe('The input/output complexity of sorting and related problems');
    expect(citation.meta.year).toBe(1988);
    expect(gateway.calls[0].messages[0].content).toContain('No verified external record');
  });

  it('404s an unknown reference and 412s without a model', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'POST', url: url('micro'), payload: { kind: 'citation', referenceIndex: 99, contextText: '' } });
    expect(res.statusCode).toBe(404);
    const bare = buildServer({ storage: new InMemoryStorageAdapter([makeSampleSnapshot()]) });
    const noModel = await bare.inject({ method: 'POST', url: url('micro'), payload: { kind: 'concept', text: 'x', contextText: '' } });
    expect(noModel.statusCode).toBe(412);
  });
});

describe('POST assist/translate', () => {
  it('fills zhAssist per sentence, keeps domain terms in English, saves the box', async () => {
    const { app, gateway, storage } = await setup();
    // paragraph 0 has one sentence mentioning self-attention (a paper term)
    gateway.enqueue(JSON.stringify({ sentences: [{ index: 0, zhAssist: '自注意力机制的复杂度是二次的。' }] })); // term translated away
    gateway.enqueue(JSON.stringify({ sentences: [{ index: 0, zhAssist: 'Transformer 很慢，因为 self-attention 的复杂度是 $N$ 的二次方。' }] }));
    const res = await app.inject({ method: 'POST', url: url('translate'), payload: { boxId: SAMPLE_IDS.foldClaims, paragraphIndexes: [0] } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(gateway.calls).toHaveLength(2);
    expect(gateway.calls[1].messages[0].content).toContain('must stay in English: Self-Attention');
    expect(body.filled).toHaveLength(1);
    expect(body.filled[0].sentences[0].zhAssist).toContain('self-attention');
    const saved = (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!.boxes.find((b) => b.id === SAMPLE_IDS.foldClaims) as FoldBox;
    expect(saved.payload.paragraphs[0].sentences[0].zhAssist).toContain('self-attention');
    const original = makeSampleSnapshot().boxes.find((b) => b.id === SAMPLE_IDS.foldClaims) as FoldBox;
    expect(saved.payload.paragraphs[0].text).toBe(original.payload.paragraphs[0].text);
  });

  it('writes the sentences and nothing else: what the user changes in the card meanwhile stays', async () => {
    const { app, gateway, storage } = await setup();
    const rename = (b: CanvasBox) => ({ ...b, payload: { ...b.payload, title: '我的名字' } }) as CanvasBox;
    gateway.respondWith(afterAChange(storage, SAMPLE_IDS.foldClaims, rename, JSON.stringify({ sentences: [{ index: 0, zhAssist: 'self-attention 很慢。' }] })));
    const res = await app.inject({ method: 'POST', url: url('translate'), payload: { boxId: SAMPLE_IDS.foldClaims, paragraphIndexes: [0] } });
    expect(Object.keys(res.json())).toEqual(['filled']);
    const saved = (await boxIn(storage, SAMPLE_IDS.foldClaims)) as FoldBox;
    expect([saved.payload.title, saved.payload.paragraphs[0].sentences[0].zhAssist]).toEqual(['我的名字', 'self-attention 很慢。']);
  });

  it('leaves a sentence untranslated when the term is still dropped after the retry', async () => {
    const { app, gateway } = await setup();
    gateway.respondWith(JSON.stringify({ sentences: [{ index: 0, zhAssist: '自注意力很慢。' }] }));
    const res = await app.inject({ method: 'POST', url: url('translate'), payload: { boxId: SAMPLE_IDS.foldClaims, paragraphIndexes: [0] } });
    expect(res.json().filled[0].sentences[0].zhAssist).toBeNull();
  });

  it('404s a box that is not a FoldBox', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'POST', url: url('translate'), payload: { boxId: SAMPLE_IDS.note } });
    expect(res.statusCode).toBe(404);
  });
});

describe('POST assist/sentence', () => {
  it('returns the assist text', async () => {
    const { app, gateway } = await setup();
    gateway.enqueue('我们提出 FlashAttention。');
    const res = await app.inject({ method: 'POST', url: url('sentence'), payload: { sentence: 'We propose FlashAttention.' } });
    expect(res.json()).toEqual({ zhAssist: '我们提出 FlashAttention。' });
  });
});

describe('POST assist/collect', () => {
  const anchor = { workspaceId: SAMPLE_WS_ID, boxId: SAMPLE_IDS.foldMethod, paragraphIndex: 0, sourceParagraphIndex: 4, pageNumber: 2, quote: null };

  it('creates a vocab entry, then merges the next selection of the same lemma', async () => {
    const { app, gateway, storage } = await setup();
    const vocab = JSON.stringify({ kind: 'language_vocab', lemma: 'corroborate', phonetic: null, contextualMeaningZh: '证实', collocations: ['corroborate the claim'] });
    gateway.enqueue(vocab, vocab);
    const first = await app.inject({ method: 'POST', url: url('collect'), payload: { text: 'corroborates', contextSentence: 'This corroborates X.', anchor } });
    expect(first.statusCode).toBe(201);
    expect(first.json().merged).toBe(false);
    expect(first.json().item.link.addedBy).toBe('user');
    const second = await app.inject({ method: 'POST', url: url('collect'), payload: { text: 'corroborated', contextSentence: 'Results corroborated Y.', anchor } });
    const body = second.json();
    expect(body.merged).toBe(true);
    expect(body.item.entry.id).toBe(first.json().item.entry.id);
    expect(body.item.entry.examples.map((e: { sentence: string }) => e.sentence)).toEqual(['This corroborates X.', 'Results corroborated Y.']);
    expect((await storage.listDictionary({ workspaceId: SAMPLE_WS_ID, kind: 'language_vocab' })).length).toBe(2);
  });

  it('merges into an existing domain term and keeps its mastered status', async () => {
    const { app, gateway } = await setup();
    gateway.enqueue(JSON.stringify({ kind: 'domain_term', canonicalTerm: 'hbm', aliases: ['HBM'], intuitionZh: '新释义', roleInPaperZh: '瓶颈' }));
    const res = await app.inject({ method: 'POST', url: url('collect'), payload: { text: 'HBM', contextSentence: '', anchor, kindHint: 'domain_term' } });
    const body = res.json();
    expect(body.merged).toBe(true);
    expect(body.item.entry.id).toBe(SAMPLE_IDS.termHbm);
    expect(body.item.entry.masteryStatus).toBe('mastered');
    expect(body.item.entry.intuitionZh).toBe('GPU 上容量大但比 SRAM 慢的显存。');
    expect(gateway.calls[0].messages[0].content).toContain('domain_term');
  });
});

describe('POST assist/citation-card', () => {
  it('offline: unverified_context_only, no abstract, and invented numbers are removed', async () => {
    const { app, gateway, storage } = await setup();
    const invented = '- Chen 等人提出 gradient checkpointing。\n- 本文在 GPT-2 上快 9.9 倍。';
    gateway.enqueue(invented, invented);
    const res = await app.inject({ method: 'POST', url: url('citation-card'), payload: { referenceIndex: 2, boxId: SAMPLE_IDS.citation } });
    expect(res.statusCode).toBe(200);
    const { payload } = res.json() as { payload: { paper: { verificationStatus: string; meta: { title: string } }; abstract: string | null; comparisonWithCurrentZh: string; citationKey: string } };
    expect(payload.paper.verificationStatus).toBe('unverified_context_only');
    expect(payload.paper.meta.title).toBe('Training deep nets with sublinear memory cost');
    expect(payload.abstract).toBeNull();
    expect(payload.citationKey).toBe('ref-2');
    expect(payload.comparisonWithCurrentZh).toContain('gradient checkpointing');
    expect(payload.comparisonWithCurrentZh).not.toContain('9.9');
    expect(gateway.calls[0].tier).toBe('strong');
    expect(gateway.calls[0].system).toBe(CITATION_CARD_SYSTEM_PROMPT);
    expect(gateway.calls[1].messages[0].content).toContain('9.9');
    expect((await boxIn(storage, SAMPLE_IDS.citation))!.payload).toEqual(payload);
  });

  it('a card that is carried elsewhere while it is looked up stays there, and one that is gone stays away', async () => {
    const { app, gateway, storage } = await setup();
    const carry = (b: CanvasBox) => ({ ...b, homeId: SAMPLE_IDS.foldClaims }) as CanvasBox;
    gateway.respondWith(afterAChange(storage, SAMPLE_IDS.citation, carry, '- 两者都用 recomputation。'));
    const ask = () => app.inject({ method: 'POST', url: url('citation-card'), payload: { referenceIndex: 2, boxId: SAMPLE_IDS.citation } });
    await ask();
    expect(await boxIn(storage, SAMPLE_IDS.citation)).toMatchObject({ homeId: SAMPLE_IDS.foldClaims, payload: { status: 'ready' } });
    gateway.respondWith(async () => {
      const s = (await storage.getWorkspaceSnapshot(SAMPLE_WS_ID))!;
      await storage.saveWorkspaceSnapshot({ ...s, boxes: s.boxes.filter((b) => b.id !== SAMPLE_IDS.citation) });
      return '- 两者都用 recomputation。';
    });
    expect((await ask()).statusCode).toBe(200);
    expect(await boxIn(storage, SAMPLE_IDS.citation)).toBeUndefined();
  });

  it('verified: official abstract from the scholarly source, from a read-next item', async () => {
    const scholar = new FakeScholar().known(
      { title: 'Training deep nets with sublinear memory cost', authors: ['Tianqi Chen'], year: 2016, venue: 'arXiv', doi: null, arxivId: '1604.06174', url: null, abstract: 'Official abstract.' },
      { retracted: false },
    );
    const { app, gateway } = await setup({ scholar });
    gateway.enqueue('- 两者都用 recomputation。');
    const res = await app.inject({ method: 'POST', url: url('citation-card'), payload: { readNextItemId: SAMPLE_IDS.readNext } });
    const { payload } = res.json();
    expect(payload.paper.verificationStatus).toBe('verified');
    expect(payload.abstract).toBe('Official abstract.');
    expect(payload.referenceIndex).toBe(2);
  });

  it('400s without any target and 404s an unknown box', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'POST', url: url('citation-card'), payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: url('citation-card'), payload: { referenceIndex: 2, boxId: 'nope' } })).statusCode).toBe(404);
  });
});
