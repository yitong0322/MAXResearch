// Shared inline styles for reading components. Every value comes from smartkit-tokens.css variables.
import type { CSSProperties } from 'react';
import type { ColorFamily } from '../../../shared/types';
import { familyVar } from '../shared/colors';

/** Small SmartTag (22px high capsule). */
export const tagStyle = (family: ColorFamily): CSSProperties => ({
  flex: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  height: 22,
  boxSizing: 'border-box',
  borderRadius: 'var(--sk-radius-pill)',
  padding: '0 8px',
  fontSize: 'var(--sk-font-mini)',
  fontWeight: 'var(--sk-weight-mini)',
  color: familyVar(family, 'text'),
  background: familyVar(family, 'surface'),
  whiteSpace: 'nowrap',
});

/** Capsule text button. `solid` uses the family's solid fill. */
export const pillButton = (family: ColorFamily = 'blue', solid = false): CSSProperties => ({
  border: 'none',
  cursor: 'pointer',
  borderRadius: 'var(--sk-radius-pill)',
  height: 26,
  padding: '0 10px',
  fontFamily: 'inherit',
  fontSize: 'var(--sk-font-tag)',
  fontWeight: 'var(--sk-weight-tag)',
  color: solid ? familyVar(family, 'on') : familyVar(family, 'text'),
  background: solid ? familyVar(family, 'solid') : familyVar(family, 'surface'),
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  whiteSpace: 'nowrap',
  flex: 'none',
});

/** Primary action button (blue fill), 32px chip height. */
export const primaryButton: CSSProperties = {
  border: 'none',
  cursor: 'pointer',
  borderRadius: 'var(--sk-radius-pill)',
  height: 32,
  padding: '0 14px',
  fontFamily: 'inherit',
  fontSize: 'var(--sk-font-caption)',
  fontWeight: 'var(--sk-weight-tag)',
  color: 'var(--sk-on-primary-fill)',
  background: 'var(--sk-primary-fill)',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  whiteSpace: 'nowrap',
  flex: 'none',
};

export const iconButton: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 28,
  height: 28,
  padding: 0,
  border: 'none',
  cursor: 'pointer',
  borderRadius: 'var(--sk-radius-pill)',
  background: 'var(--sk-fill)',
  color: 'var(--sk-ink2)',
  flex: 'none',
};

/** White card shell shared by every box (24px radius, 0.5px border, card shadow; selected ring). */
export const cardShell = (selected: boolean | undefined, ring: ColorFamily = 'blue'): CSSProperties => ({
  position: 'relative',
  width: '100%',
  height: '100%',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  borderRadius: 'var(--sk-radius-card)',
  background: 'var(--sk-card)',
  border: '0.5px solid var(--sk-border)',
  boxShadow: selected ? `0 0 0 2px ${familyVar(ring, 'mid')}, var(--sk-shadow-card)` : 'var(--sk-shadow-card)',
  color: 'var(--sk-ink)',
  fontFamily: 'var(--sk-font-family)',
  fontSize: 'var(--sk-font-caption)',
  lineHeight: 'var(--sk-line-body)',
  transition: 'box-shadow var(--sk-duration-in-page) var(--sk-ease)',
});

export const inputStyle: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '7px 10px',
  borderRadius: 'var(--sk-radius-input)',
  border: '0.5px solid var(--sk-border)',
  background: 'var(--sk-page)',
  color: 'var(--sk-ink)',
  fontFamily: 'inherit',
  fontSize: 'var(--sk-font-caption)',
  lineHeight: 'var(--sk-line-body)',
  outline: 'none',
};

export const alertStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 8,
  padding: '8px 10px',
  borderRadius: 'var(--sk-radius-input)',
  background: 'var(--sk-red-surface)',
  color: 'var(--sk-danger)',
  fontSize: 'var(--sk-font-tag)',
  flex: 'none',
};

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
