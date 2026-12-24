// The words of the paper one has to do with right now: those that are selected, and the marked ones one points at.
import { create } from 'zustand';
import type { Quote } from '../../shared/types';
import type { Rect } from '../views/layout';
import { useWorkspaceStore } from './workspaceStore';

export interface Selected {
  /** The piece of the canvas they are on, and where, seen from its corner. */
  piece: string;
  at: Rect;
  quote: Quote;
  /** The way they are copied: with the lines of the page. */
  copy: string;
  /** Not while the mouse still goes over them. */
  done: boolean;
}

export const useSelected = create<{ now: Selected | null }>()(() => ({ now: null }));

export function selectNothing(): void {
  window.getSelection()?.removeAllRanges();
  useSelected.setState({ now: null });
}

/** The highlight, note or question one points at, by its words or by its block. */
const usePointedAt = create<{ id: string | null }>()(() => ({ id: null }));
export const pointAt = (id: string | null): void => {
  if (usePointedAt.getState().id !== id) usePointedAt.setState({ id });
};
export const asPointed = (id: string) => ({ onPointerEnter: () => pointAt(id), onPointerLeave: () => pointAt(null) });

/** 双语对照: the sentence of a card one points at, in English on its page or in Chinese beside it. */
const useSaid = create<{ key: string | null }>()(() => ({ key: null }));
export const sentenceKey = (boxId: string, paragraphIndex: number, sentenceIndex: number) => `${boxId}/${paragraphIndex}/${sentenceIndex}`;
export const say = (key: string | null): void => {
  if (useSaid.getState().key !== key) useSaid.setState({ key });
};
export const useIsSaid = (key: string): boolean => useSaid((s) => s.key === key);
export const saidNow = (): string | null => useSaid.getState().key;
export const useSaidKey = (): string | null => useSaid((s) => s.key);

/** Its words and its block light up together, when one points at either of them or has picked it. */
export function useIsLit(...ids: string[]): boolean {
  const pointed = usePointedAt((s) => s.id !== null && ids.includes(s.id));
  const picked = useWorkspaceStore((s) => s.ui.selectedBoxIds.some((id) => ids.includes(id)));
  return pointed || picked;
}
