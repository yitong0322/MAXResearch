// The two ways of marking words, in the row of buttons beside them: with a highlighter, or with a line under them. The
// colours beside it are those of the way that is chosen; new words are marked the way one marked the last ones.
import { Highlighter, Underline, type LucideIcon } from 'lucide-react';
import { create } from 'zustand';
import type { ColorFamily, MarkStyle } from '../../../shared/types';
import { HIGHLIGHT_COLORS, nameOfMark } from '../shared/colors';
import { ColorDots } from './ColorDots';

/** The way the last words were marked. */
export const useMarkStyle = create<{ style: MarkStyle }>()(() => ({ style: 'highlight' }));

const STYLES: Record<MarkStyle, { label: string; colors: string; icon: LucideIcon }> = {
  highlight: { label: '高亮', colors: '高亮颜色', icon: Highlighter },
  underline: { label: '下划线', colors: '下划线颜色', icon: Underline },
};

/** What a mark of this kind is called. */
export const styleName = (style: MarkStyle = 'highlight'): string => STYLES[style].label;

interface MarkStylesProps {
  style: MarkStyle;
  onStyle: (style: MarkStyle) => void;
  color: ColorFamily | null;
  onColor: (color: ColorFamily) => void;
}

export function MarkStyles({ style, onStyle, color, onColor }: MarkStylesProps) {
  const choose = (s: MarkStyle) => {
    useMarkStyle.setState({ style: s });
    if (s !== style) onStyle(s);
  };
  return (
    <>
      <div role="radiogroup" aria-label="标记方式" className="mx-mark-styles">
        {(Object.keys(STYLES) as MarkStyle[]).map((s) => {
          const { label, icon: Icon } = STYLES[s];
          return (
            <button key={s} type="button" role="radio" aria-checked={s === style} aria-label={label} title={label} onClick={() => choose(s)}>
              <Icon size={15} aria-hidden />
            </button>
          );
        })}
      </div>
      <ColorDots label={STYLES[style].colors} colors={HIGHLIGHT_COLORS} nameOf={nameOfMark} value={color} onPick={(c) => (useMarkStyle.setState({ style }), onColor(c))} />
    </>
  );
}
