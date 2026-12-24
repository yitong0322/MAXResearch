// Selecting words with the mouse: jsdom has the selection, but does not make one from where the pointer goes.
import { fireEvent } from '@testing-library/react';

/** Selects the first `words` inside `el` and lets go of the mouse there. They may run over several text nodes. */
export function selectWords(el: HTMLElement, words: string): void {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  const from = nodes.map((n) => n.data).join('').indexOf(words);
  if (from < 0) throw new Error(`no "${words}" in "${el.textContent}"`);
  const range = document.createRange();
  let at = 0;
  for (const node of nodes) {
    const end = at + node.length;
    if (from >= at && from < end) range.setStart(node, from - at);
    if (from + words.length > at && from + words.length <= end) range.setEnd(node, from + words.length - at);
    at = end;
  }
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent.mouseUp(el);
}
