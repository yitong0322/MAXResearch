// 整理 asks for the boxes to be arranged anew, instead of as they stood before (useDrawn).
import { create } from 'zustand';

export const useArranging = create<{ anew: number }>()(() => ({ anew: 0 }));

export const arrangeAnew = () => useArranging.setState((s) => ({ anew: s.anew + 1 }));
