// SmartKit glass surface (SmartGlass): thin blur + card-color gradient (80% → 52%), 1px inner edge, 0.5px outer line.
// Solid, it is the same without seeing through it.
import type { CSSProperties, ElementType, HTMLAttributes, ReactNode } from 'react';

export type GlassRadius = 'card' | 'info' | 'input' | 'listIcon' | 'pill';

const radiusVar: Record<GlassRadius, string> = {
  card: 'var(--sk-radius-card)',
  info: 'var(--sk-radius-info)',
  input: 'var(--sk-radius-input)',
  listIcon: 'var(--sk-radius-list-icon)',
  pill: 'var(--sk-radius-pill)',
};

export interface GlassSurfaceProps extends HTMLAttributes<HTMLElement> {
  as?: ElementType;
  radius?: GlassRadius;
  /** 'card' (default) or 'pill' shadow strength. */
  shadow?: 'card' | 'pill' | 'none';
  /** Opaque, for what lies over pages of the original: they are white in either theme and their figures can be black, so
   * that text on glass over them cannot be read. */
  solid?: boolean;
  children?: ReactNode;
}

export function GlassSurface({ as: Tag = 'div', radius = 'card', shadow = 'card', solid, className, style, children, ...rest }: GlassSurfaceProps) {
  const css: CSSProperties = {
    background: solid ? 'var(--sk-card)' : 'var(--sk-glass-gradient)',
    backdropFilter: solid ? 'none' : 'var(--sk-glass-blur)',
    WebkitBackdropFilter: solid ? 'none' : 'var(--sk-glass-blur)',
    border: 'var(--sk-glass-border-outer)',
    borderRadius: radiusVar[radius],
    boxShadow:
      shadow === 'none'
        ? 'var(--sk-glass-border-inner)'
        : `var(--sk-glass-border-inner), var(--sk-shadow-${shadow === 'pill' ? 'pill' : 'card'})`,
    ...style,
  };
  return (
    <Tag className={['sk-glass-surface', className].filter(Boolean).join(' ')} style={css} {...rest}>
      {children}
    </Tag>
  );
}
