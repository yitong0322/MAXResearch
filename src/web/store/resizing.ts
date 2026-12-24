// The card whose corner is being dragged in 嵌套框, and how wide it is to be drawn till it is let go (CardPiece, useDrawn).
// Nothing of it is kept in the document until then: letting go is one step to undo.
import { create } from 'zustand';

export interface Resizing { id: string; w: number }

export const useResizing = create<{ now: Resizing | null }>()(() => ({ now: null }));
