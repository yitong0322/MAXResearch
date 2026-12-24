// The error bridge of an interactive card is put in again each time; one put in before the rename to MaxResearch
// is taken out too, so a card made then never reports its errors twice.
import { describe, expect, it } from 'vitest';
import { wrapHtmlWithErrorBridge } from '../../src/shared/sandboxBridge';

describe('the error bridge of an interactive card', () => {
  it('replaces a bridge from before the rename', () => {
    const old = `<html><head><script data-maxpaper-bridge>(function(){window.parent.postMessage({type:'MAXPAPER_SANDBOX_ERROR'},'*')})();</script><title>t</title></head><body></body></html>`;
    const html = wrapHtmlWithErrorBridge(old, 'box_1');
    expect(html).not.toContain('MAXPAPER_SANDBOX_ERROR');
    expect(html.match(/MAXRESEARCH_SANDBOX_ERROR/g)).toHaveLength(1);
    expect(wrapHtmlWithErrorBridge(html, 'box_1')).toBe(html);
  });
});
