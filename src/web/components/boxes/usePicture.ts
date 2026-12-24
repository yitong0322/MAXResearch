// The picture of a figure, or why there is none to show.
import { useState } from 'react';
import type { FigureTableBoxPayload } from '../../../shared/types';

export function usePicture({ imageUrl, status }: FigureTableBoxPayload): { src: string | null; onError(): void; missing: string } {
  const [broken, setBroken] = useState<string | null>(null);
  return {
    src: imageUrl && imageUrl !== broken ? imageUrl : null,
    onError: () => setBroken(imageUrl),
    missing: imageUrl ? '图片没有加载出来' : status === 'pending' ? '正在截取图表…' : '没有提取到这张图的图片',
  };
}
