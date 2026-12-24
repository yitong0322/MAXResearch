// SmartKit color-family helpers. Every color comes from smartkit-tokens.css variables.
import { semanticOf } from '../../../shared/cardText';
import type { ColorFamily, HighlightSemantic } from '../../../shared/types';

export type ColorStep = 'surface' | 'soft' | 'mid' | 'strong' | 'solid' | 'text' | 'deep' | 'on';

/** `var(--sk-<family>-<step>)` */
export const familyVar = (family: ColorFamily, step: ColorStep): string => `var(--sk-${family}-${step})`;

/** Marked with a highlighter: the colour is as light in the dark theme, so what is written on it stays dark. */
export const highlighted = (family: ColorFamily) => ({ background: familyVar(family, 'mid'), color: familyVar(family, 'on') });

/** Where a line under words is drawn: on the page of a file, which is white in both themes; on a dark ground of a
 * page (light words); or on the app's own cards, which follow the theme. */
export type Ground = 'paper' | 'dark' | 'app';

/** The colour of a line under words, at 3:1 or more against its ground in both themes: on white paper half way
 * from `solid` to `on` (the one is light in the dark theme, the other dark in both, so it keeps its hue there), `mid` on a
 * dark ground, and in the app the step of text, which is light in the dark theme. */
export const underInk = (family: ColorFamily, ground: Ground): string =>
  ground === 'paper' ? `color-mix(in srgb, ${familyVar(family, 'solid')} 50%, ${familyVar(family, 'on')})` : familyVar(family, ground === 'dark' ? 'mid' : 'text');

/** Marked with a line under the words, on the app's own cards. */
export const underlined = (family: ColorFamily) => ({
  textDecorationLine: 'underline',
  textDecorationStyle: 'solid',
  textDecorationColor: underInk(family, 'app'),
  textDecorationThickness: '2px',
  textUnderlineOffset: '3px',
} as const);

export const COLOR_LABELS: Record<ColorFamily, string> = {
  gray: '灰色',
  blue: '蓝色',
  teal: '青色',
  green: '绿色',
  yellow: '黄色',
  orange: '橙色',
  red: '红色',
  pink: '粉色',
  purple: '紫色',
};

/** What one can mark words with: four colours that mean something, and two that do not. */
export const HIGHLIGHT_COLORS: readonly ColorFamily[] = ['yellow', 'blue', 'green', 'red', 'pink', 'purple'];

export const SEMANTIC_LABELS: Record<HighlightSemantic, string> = {
  claim: '核心主张',
  method: '方法 / 公式',
  evidence: '实验证据',
  critique: '存疑 / 局限',
};

/** A colour on words of the paper, with what it means there. */
export function nameOfMark(color: ColorFamily): string {
  const semantic = semanticOf(color);
  return semantic ? `${SEMANTIC_LABELS[semantic]}（${COLOR_LABELS[color]}）` : COLOR_LABELS[color];
}
