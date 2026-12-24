// In an export, as on the canvas, a figure's picture fills the width it has; a tall one stops at 240 and keeps its
// shape in the middle.
import { describe, expect, it } from 'vitest';
import { paperCss } from '../../src/server/export/style';

describe('the pictures of an export', () => {
  it('fill the width, stop at 240 high, keep their shape', () => {
    const rule = /\.mx-pic\{([^}]*)\}/.exec(paperCss)![1];
    expect(rule).toContain('width:100%');
    expect(rule).toContain('max-height:240px');
    expect(rule).toContain('object-fit:contain');
  });
});

describe('a line under words in an export', () => {
  it('is drawn in the text colour of its family, 2 thick, under the words', () => {
    const rule = /\.mx-ul\{([^}]*)\}/.exec(paperCss)![1];
    expect(rule).toContain('text-decoration:underline solid 2px var(--c-text)');
    expect(rule).toContain('background:none');
  });
});
