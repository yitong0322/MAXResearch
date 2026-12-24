import { describe, expect, it } from 'vitest';
import { createBox } from '../../../src/shared/factories';
import type { ExtraBox, VerifiedPaper } from '../../../src/shared/types';
import { nameOf } from '../../../src/web/components/paper/words';
import { drawnOf } from '../../helpers/drawn';
import { cardId, makePaper } from '../../helpers/paper';

const of = (box: ExtraBox) => nameOf({ kind: 'extra', box, card: null, id: box.id, x: 0, y: 0, w: 0, h: 0 });
const ws = { workspaceId: 'ws' };
const verified = (title: string): VerifiedPaper => ({
  meta: { title, authors: [], year: null, venue: null, doi: null, arxivId: null, url: null, abstract: null },
  verificationStatus: 'verified', retracted: false, correctionNotice: null, matchedBy: null, citationCount: null, fetchedAt: '',
});

describe('what a piece is called', () => {
  it('a block by the first words in it, or by what it is', () => {
    expect(of(createBox({ type: 'note', ...ws, payload: { markdownContent: '\n## 记住 $R$\n后面' } }))).toBe('记住 $R$');
    expect(of(createBox({ type: 'note', ...ws }))).toBe('我的笔记');
    expect(of(createBox({ type: 'qa', ...ws, payload: { messages: [{ id: 'q', role: 'user', content: '为什么？', createdAt: '' }] } }))).toBe('为什么？');
    expect(of(createBox({ type: 'qa', ...ws }))).toBe('追问');
    expect(of(createBox({ type: 'interactive', ...ws, payload: { prompt: '画出来' } }))).toBe('画出来');
    expect(of(createBox({ type: 'interactive', ...ws }))).toBe('互动演示');
    expect(of(createBox({ type: 'figure_table', ...ws, payload: { label: 'Figure 3' } }))).toBe('Figure 3');
    expect(of(createBox({ type: 'citation', ...ws, payload: { paper: verified('Dao et al.') } }))).toBe('Dao et al.');
  });

  it('a card by its title, a page by its number, a box by its name', () => {
    const { items } = drawnOf(makePaper({ tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 1] }] }, { title: 'B' }] }), 'nested', 'takeaway').layout;
    expect(items.filter((i) => i.id === cardId('a') || i.kind === 'frame').map(nameOf)).toEqual(expect.arrayContaining(['a', 'A']));
    expect(nameOf(drawnOf(makePaper({ tree: [{ title: 'A', pages: [1, 1] }, { title: 'B' }] }), 'read', 'full').layout.items.find((i) => i.kind === 'page')!)).toBe('第 1 页');
  });
});
