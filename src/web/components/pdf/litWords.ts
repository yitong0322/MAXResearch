// The words an answer of 问 AI comes from, lit for a moment on their page in the drawer of the original: the page is read
// for its words only then, they are looked for there, and the drawer goes to them.
import { useEffect, useState, type RefObject } from 'react';
import type { CropRect } from '../../../shared/types';
import { useAskAi } from '../../store/askAi';
import { findOnPage } from '../paper/measure';
import '../shared/ask.css';

export interface LitLines {
  /** For SourcePage: while there are words to light on this page. */
  onWords?: (words: HTMLElement | null) => void;
  /** For PageMarks. */
  flash: { nonce: number; rects: CropRect[] } | null;
}

/** `scroller`: what the page scrolls in. The page is the `.mx-piece` around the words. */
export function useLitLines(sourceId: string | null, page: number, scroller: RefObject<HTMLElement | null>): LitLines {
  const lit = useAskAi((s) => (s.lit && s.lit.sourceId === sourceId && s.lit.page === page ? s.lit : null));
  const [words, setWords] = useState<HTMLElement | null>(null);
  const [flash, setFlash] = useState<LitLines['flash']>(null);

  useEffect(() => {
    if (!words || !lit) return;
    const found = lit.texts.flatMap((text) => findOnPage(words, { text, sourceId: lit.sourceId, page: lit.page, rects: [] })?.at.rects ?? []);
    // a caption or a table is not always found by its letters: then all of the figure
    const rects = found.length ? found : lit.figures;
    setFlash({ nonce: lit.nonce, rects });
    const piece = words.closest<HTMLElement>('.mx-piece');
    const box = scroller.current;
    if (!rects.length || !piece || !box) return;
    const top = piece.offsetTop + Math.min(...rects.map((r) => r.y)) * piece.offsetHeight;
    const bottom = piece.offsetTop + Math.max(...rects.map((r) => r.y + r.h)) * piece.offsetHeight;
    if (top < box.scrollTop || bottom > box.scrollTop + box.clientHeight) box.scrollTo?.({ top: Math.max(0, top - 48), behavior: 'smooth' });
  }, [words, lit, scroller]);

  return { onWords: lit ? setWords : undefined, flash: flash && lit && flash.nonce === lit.nonce ? flash : null };
}
