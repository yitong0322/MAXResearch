// What the canvas draws of a paper, with every piece as large as the test says, as useDrawn makes it in the App.
import { outlineOf } from '../../src/shared/outline';
import type { PaperView, Size, TextLevel, WorkspaceSnapshot } from '../../src/shared/types';
import type { Drawn } from '../../src/web/components/paper/useDrawn';
import { sceneOf } from '../../src/web/views/scene';

interface Options { opened?: string[]; sizeOf?: (id: string) => Size; compare?: boolean }

export function drawnOf(paper: WorkspaceSnapshot, view: PaperView, level: TextLevel, { opened = [], sizeOf = () => ({ w: 256, h: 100 }), compare = false }: Options = {}): Drawn {
  const outline = outlineOf(paper);
  const ids = new Set(opened);
  const scene = sceneOf({ outline, edges: paper.edges, sources: paper.sources, view, level, opened: ids, onlyCited: false, compare, sizeOf, ratioOf: () => 0.75 });
  return { view, level, outline, scene, look: JSON.stringify([view, level, compare]), opened: ids, settled: true, layout: scene.layout, compare };
}
