// How the window is shared out between the documents sidebar on the left, the argument tree on the right, the canvas
// between them, the two rows of controls over it and the drawers on its right. The values are those of the layout
// spec.
import { describe, expect, it } from 'vitest';
import {
  CANVAS_FLOOR,
  canvasChrome,
  CHAT_BUTTON,
  OVERLAY_GAP,
  openDrawerWidth,
  SIDEBAR_BUTTON_MIN,
  sidebarLimits,
  TOP_ROW_MIN,
  TREE_BUTTON,
  type ChromeInput,
} from '../../src/web/utils/chromeLayout';
import { CANVAS_MIN_WIDTH } from '../../src/web/utils/sidebarLayout';

/** The documents sidebar alone, as with no document open: no argument tree on the right, nor a button for one. The
 * drawers follow the same rules whatever is beside the canvas area. */
const at = (viewportWidth: number, sidebarOpen = true, drawerWidth = 0, sidebarWidth = 260) =>
  canvasChrome({ viewportWidth, sidebarOpen, sidebarWidth, tree: 'none', treeWidth: 260, drawerWidth });

/** A document open: the argument tree on the right too, both at their default width unless said otherwise. */
const both = (viewportWidth: number, more: Partial<ChromeInput> = {}) =>
  canvasChrome({ viewportWidth, sidebarOpen: true, sidebarWidth: 260, tree: 'shown', treeWidth: 260, drawerWidth: 0, ...more });

const limits = (viewportWidth: number, more: Partial<ChromeInput> = {}) =>
  sidebarLimits({ viewportWidth, sidebarOpen: true, sidebarWidth: 260, tree: 'shown', treeWidth: 260, ...more });

describe('canvasChrome: the documents sidebar alone', () => {
  it('1512 with the sidebar: the canvas area 1252, the rows 1220, the list at its widest', () =>
    expect(at(1512)).toEqual({
      tree: 'none',
      chat: 'none',
      sidebarWidth: 260,
      treeWidth: 0,
      chatWidth: 0,
      canvasWidth: 1252,
      pdfWidth: 540,
      drawerCover: 0,
      fitCover: 0,
      rowWidth: 1220,
      titleMax: 320,
      readNextWidth: 720,
      noticesRight: 16,
    }));

  it('1100 with the sidebar: drawn 220 so the canvas keeps 880', () =>
    expect(at(1100)).toMatchObject({ sidebarWidth: 220, canvasWidth: 880, rowWidth: 848 }));

  it('a wide stored sidebar is drawn narrower where the canvas would get less than 880, without forgetting its width', () =>
    expect(at(1280, true, 0, 480)).toMatchObject({ sidebarWidth: 400, canvasWidth: 880 }));

  it('the sidebar hidden: the canvas area is the whole window', () =>
    expect(at(1512, false)).toMatchObject({ sidebarWidth: 0, canvasWidth: 1512, rowWidth: 1480, titleMax: 320 }));

  it('the title button shrinks before the tools do, to its icon under 96', () => {
    // the page counter and the tools need 602 at their widest
    expect(TOP_ROW_MIN).toBe(610);
    expect(at(1100, false).titleMax).toBe(320);
    expect(at(810, false).titleMax).toBe(156);
    expect(at(750, false).titleMax).toBe(96);
    expect(at(749, false).titleMax).toBeNull();
  });

  it('the top row keeps to one line in the narrowest canvas area the sidebar leaves', () =>
    expect(CANVAS_MIN_WIDTH - 2 * OVERLAY_GAP).toBeGreaterThanOrEqual(TOP_ROW_MIN));

  it('a drawer: covered part, fit beside it while 360 are left, the list beside it', () => {
    expect(at(1512, true, 420)).toMatchObject({ drawerCover: 436, fitCover: 436, readNextWidth: 720 });
    expect(at(1512, true, 540)).toMatchObject({ drawerCover: 556, fitCover: 556, readNextWidth: 668 });
    expect(at(1280, true, 540)).toMatchObject({ canvasWidth: 1020, drawerCover: 556, fitCover: 556, readNextWidth: 436 });
    expect(at(1100, true, 420)).toMatchObject({ drawerCover: 436, fitCover: 436, readNextWidth: 416 });
    expect(at(1100, true, 540)).toMatchObject({ drawerCover: 556, fitCover: 0, readNextWidth: 296 });
    expect(at(948, false, 540).fitCover).toBe(556);
    expect(at(947, false, 540).fitCover).toBe(0);
  });

  it('a drawer lies between the rows: it takes nothing from them, nor from the title', () =>
    expect(at(1512, true, 540)).toMatchObject({ rowWidth: 1220, titleMax: 320 }));

  it("the notices: a panel's gap short of a drawer, and never under 280 wide, also in a window narrower than supported", () => {
    expect(at(1512).noticesRight).toBe(16);
    expect(at(1512, true, 420).noticesRight).toBe(448);
    expect(at(1512, true, 540).noticesRight).toBe(568);
    expect(at(1100, true, 540).noticesRight).toBe(568); // a column of 296 beside the drawer
    // 756 with the sidebar at its narrowest, 200: the drawer covers all of the 556 wide canvas area. The notices keep
    // 280 and lie over the drawer's edge.
    expect(at(756, true, 540).noticesRight).toBe(260);
  });

  it('the list never goes under 280, also in a window narrower than supported', () =>
    expect(at(756, false, 540).readNextWidth).toBe(280));

  it('the list is as wide as the row up to 720', () => {
    expect(at(752, false).readNextWidth).toBe(720);
    expect(at(751, false).readNextWidth).toBe(719);
  });
});

describe('canvasChrome: the argument tree on the right as well', () => {
  it.each([
    [1512, 260, 260, 992],
    [1440, 260, 260, 920],
    [1340, 260, 200, 880],
    [1280, 200, 200, 880],
    [1100, 200, 200, 700], // under 1280 the canvas area gets less than 880
  ])('%i wide, both stored at 260: the documents %i, the tree %i, the canvas area %i', (viewportWidth, documents, tree, canvas) =>
    expect(both(viewportWidth)).toMatchObject({ sidebarWidth: documents, treeWidth: tree, canvasWidth: canvas }),
  );

  it('the canvas area keeps 880 while the sidebars can give way: the tree first, neither under 200, the stored widths kept', () => {
    expect(both(1512, { sidebarWidth: 480, treeWidth: 480 })).toMatchObject({ sidebarWidth: 432, treeWidth: 200, canvasWidth: 880 });
    expect(both(1512, { sidebarWidth: 300, treeWidth: 480 })).toMatchObject({ sidebarWidth: 300, treeWidth: 332, canvasWidth: 880 });
    expect(both(1512, { treeWidth: 300 })).toMatchObject({ sidebarWidth: 260, treeWidth: 300, canvasWidth: 952 });
  });

  it('the tree hidden: none of the window, but its button at the end of the top row takes 53, and the documents give way for it', () => {
    expect(TREE_BUTTON).toBe(53); // an icon button of 45 and the gap of 8 before it
    expect(both(1512, { tree: 'hidden' })).toMatchObject({ sidebarWidth: 260, treeWidth: 0, canvasWidth: 1252 });
    // 1180 − 880 − 53 leaves the documents 247
    expect(both(1180, { tree: 'hidden' })).toMatchObject({ sidebarWidth: 247, canvasWidth: 933, rowWidth: 901 });
  });

  it('the documents hidden: the button that stands in for them takes at least its icon and a gap, 57, and the tree gives way for it', () => {
    expect(SIDEBAR_BUTTON_MIN).toBe(57);
    expect(both(1512, { sidebarOpen: false })).toMatchObject({ sidebarWidth: 0, treeWidth: 260, canvasWidth: 1252 });
    expect(both(1180, { sidebarOpen: false })).toMatchObject({ sidebarWidth: 0, treeWidth: 243, canvasWidth: 937, rowWidth: 905 });
  });

  it('no document open: no tree, and no button for one', () => {
    expect(both(1512, { tree: 'none' })).toMatchObject({ sidebarWidth: 260, treeWidth: 0, canvasWidth: 1252 });
    expect(both(810, { tree: 'none', sidebarOpen: false }).titleMax).toBe(156);
  });

  it('the name of the document gives way before the tools, and before the button of the hidden tree', () => {
    const hidden = { sidebarOpen: false, tree: 'hidden' } as const;
    expect(both(810, hidden).titleMax).toBe(103); // 778 − 12 − 610 − 53
    expect(both(803, hidden).titleMax).toBe(96);
    expect(both(802, hidden).titleMax).toBeNull();
    expect(both(950, { sidebarOpen: false }).titleMax).toBe(96); // the tree shown, 200: 750 − 32 − 12 − 610
    expect(both(1512, { sidebarOpen: false }).titleMax).toBe(320);
  });

  it('a drawer and the notices keep to the canvas area between the two sidebars', () => {
    expect(both(1512, { drawerWidth: 540 })).toMatchObject({ drawerCover: 556, fitCover: 556, readNextWidth: 408, noticesRight: 568 });
    expect(both(1280, { drawerWidth: 540 })).toMatchObject({ drawerCover: 556, fitCover: 0, readNextWidth: 296, noticesRight: 568 });
    expect(both(1440, { drawerWidth: 420 })).toMatchObject({ readNextWidth: 456, noticesRight: 448 });
  });
});

describe('a window too narrow for both sidebars: narrower than supported', () => {
  it('both sidebars at 200 in the narrowest window that has room for them: the top row still keeps to one line down to 1042', () => {
    expect(both(1042).rowWidth).toBe(TOP_ROW_MIN);
  });

  it('the argument tree gives way to its button where the canvas area beside both at 200 would be under the widest drawer with its gaps', () => {
    expect(CANVAS_FLOOR).toBe(572); // the PDF, 540, and 16 on either side
    expect(both(972)).toMatchObject({ tree: 'shown', sidebarWidth: 200, treeWidth: 200, canvasWidth: 572 });
    expect(both(971)).toMatchObject({ tree: 'hidden', sidebarWidth: 200, treeWidth: 0, canvasWidth: 771 });
    // half a 1512 screen: the documents at 200, and a canvas area of 556 for the PDF; the tree's button at the end of
    // the top row
    expect(both(756)).toMatchObject({ tree: 'hidden', sidebarWidth: 200, treeWidth: 0, canvasWidth: 556, rowWidth: 524 });
  });

  it('with only one of them there, nothing gives way', () => {
    expect(both(756, { sidebarOpen: false })).toMatchObject({ tree: 'shown', sidebarWidth: 0, treeWidth: 200, canvasWidth: 556 });
    expect(both(756, { tree: 'none' })).toMatchObject({ tree: 'none', sidebarWidth: 200, canvasWidth: 556 });
    expect(both(1512)).toMatchObject({ tree: 'shown' });
  });

  it('the PDF drawer is never wider than the canvas area less a gap on either side', () => {
    expect(at(1512, true, 540).pdfWidth).toBe(540);
    expect(at(772, true, 540)).toMatchObject({ canvasWidth: 572, pdfWidth: 540 });
    expect(at(700, true, 540)).toMatchObject({ canvasWidth: 500, pdfWidth: 468 });
  });
});

describe('the chat on the right', () => {
  const three = (viewportWidth: number, more: Partial<ChromeInput> = {}) => both(viewportWidth, { chat: 'shown', chatWidth: 360, ...more });

  it('takes its stored width beside the others; the canvas keeps 880 by narrowing the least important first', () => {
    // 1920: 1040 for the sidebars; 360 + 260 + 260 is 880
    expect(three(1920)).toMatchObject({ chat: 'shown', chatWidth: 360, sidebarWidth: 260, treeWidth: 260, canvasWidth: 1040 });
    // 1600: 720 for them: the tree to 200, the documents to 200, the chat to 320
    expect(three(1600)).toMatchObject({ chatWidth: 320, sidebarWidth: 200, treeWidth: 200, canvasWidth: 880 });
    // opened last, the tree gives way last: the chat and the documents go to their narrowest first
    expect(three(1600, { recent: ['tree', 'documents', 'chat'] })).toMatchObject({ treeWidth: 240, sidebarWidth: 200, chatWidth: 280 });
  });

  it('hidden, or with no document open, it takes no room', () => {
    expect(three(1440, { chat: 'hidden', tree: 'none' })).toMatchObject({ chat: 'hidden', chatWidth: 0, canvasWidth: 1180 });
    expect(three(1440, { chat: 'none', tree: 'none' })).toMatchObject({ chat: 'none', chatWidth: 0, canvasWidth: 1180 });
  });

  it('where all of them at their narrowest leave the canvas area under the PDF with its gaps, the least important are not drawn', () => {
    expect(CANVAS_FLOOR).toBe(572);
    // 1052: the chat (280) and the documents (200) leave 572; the tree would leave 372
    expect(three(1052)).toMatchObject({ chat: 'shown', chatWidth: 280, sidebarWidth: 200, tree: 'hidden', treeWidth: 0, canvasWidth: 572 });
    // the tree opened last: it stays, and the documents give way
    expect(three(1052, { recent: ['tree', 'chat', 'documents'] })).toMatchObject({ treeWidth: 200, chatWidth: 280, sidebarWidth: 0 });
    expect(three(1252)).toMatchObject({ tree: 'shown', treeWidth: 200, sidebarWidth: 200, chatWidth: 280, canvasWidth: 572 });
  });

  it('the one opened last is always drawn, however small the window', () => {
    expect(three(600, { sidebarOpen: false, tree: 'none' })).toMatchObject({ chatWidth: 280, canvasWidth: 320 });
  });

  it('hidden, its button is on the top row', () => {
    expect(CHAT_BUTTON).toBe(53);
    expect(three(1300, { sidebarOpen: false, tree: 'none', chat: 'hidden' }).titleMax).toBe(320);
    // 1268 less the gap, the tools and the button: 1268 − 12 − 610 − 53
    expect(three(800 + 500, { sidebarOpen: false, tree: 'none', chat: 'hidden' }).rowWidth).toBe(1268);
    expect(three(1000, { sidebarOpen: false, tree: 'none', chat: 'hidden' }).titleMax).toBe(968 - 12 - 610 - 53);
  });

  it('each may be dragged as far as pushes those less important to their narrowest; those more important stand as drawn', () => {
    expect(limits(1920, { chat: 'shown', chatWidth: 360 })).toEqual({ chat: 560, documents: 480, tree: 420 }); // 1040 − 360 − 260
    expect(limits(1600, { chat: 'shown', chatWidth: 360 })).toEqual({ chat: 320, documents: 200, tree: 200 });
    expect(limits(1800, { chat: 'shown', chatWidth: 360 })).toEqual({ chat: 520, documents: 360, tree: 300 });
  });

  it('the PDF lies at the right of the canvas area, beside the chat', () => {
    expect(three(1920, { drawerWidth: 540 })).toMatchObject({ pdfWidth: 540, drawerCover: 556, fitCover: 556 });
  });
});

describe('sidebarLimits: the widest each edge may be dragged', () => {
  it('the documents alone: the canvas keeps 880, the sidebar between 200 and 480', () => {
    const alone = (viewportWidth: number) => limits(viewportWidth, { tree: 'none' }).documents;
    expect([alone(1300), alone(1100), alone(1360), alone(1512), alone(3840)]).toEqual([420, 220, 480, 480, 480]);
    expect([alone(1080), alone(900), alone(0)]).toEqual([200, 200, 200]);
  });

  it("with the tree: the documents' edge may push the tree to its narrowest, the tree's edge stops at the documents as drawn", () => {
    expect(limits(1512)).toMatchObject({ documents: 432, tree: 372 });
    expect(limits(1512, { sidebarWidth: 400 })).toMatchObject({ documents: 432, tree: 232 });
    expect(limits(1512, { sidebarWidth: 480, treeWidth: 480 })).toMatchObject({ documents: 432, tree: 200 });
  });

  it('a hidden sidebar leaves its room to the other, less the button that brings it back', () => {
    expect(limits(1300, { tree: 'hidden' }).documents).toBe(367); // 1300 − 880 − 53
    expect(limits(1300, { sidebarOpen: false }).tree).toBe(363); // 1300 − 880 − 57
    expect(limits(1512, { sidebarOpen: false }).tree).toBe(480);
  });

  it('never under 200, however narrow the window', () => expect(limits(1100)).toMatchObject({ documents: 200, tree: 200 }));
});

describe('openDrawerWidth', () => {
  it.each([
    ['nothing', { pdfPreview: null, dictionaryDrawer: null, graphView: null }, 0],
    ['the PDF', { pdfPreview: { sourceId: 's', page: 1 }, dictionaryDrawer: null, graphView: null }, 540],
    ['the PDF over the dictionary', { pdfPreview: { sourceId: 's', page: 1 }, dictionaryDrawer: { scope: 'paper', tab: 'domain_term', entryId: null }, graphView: null }, 540],
    ['the dictionary', { pdfPreview: null, dictionaryDrawer: { scope: 'paper', tab: 'domain_term', entryId: null }, graphView: null }, 420],
    ['the local graph', { pdfPreview: null, dictionaryDrawer: null, graphView: 'local' }, 420],
    ['the global graph', { pdfPreview: null, dictionaryDrawer: null, graphView: 'global' }, 0],
    ['the global dictionary', { pdfPreview: null, dictionaryDrawer: { scope: 'global', tab: 'domain_term', entryId: null }, graphView: null }, 0],
  ] as const)('%s', (_name, ui, width) => expect(openDrawerWidth(ui)).toBe(width));
});
