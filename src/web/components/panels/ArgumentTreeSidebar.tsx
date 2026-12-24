// The second sidebar on the left, between the documents and the canvas: the argument tree of the open document
// (ArgumentTreeSection) under its title. It is shown or hidden on its own and its
// width is changed from its right edge; both are remembered on this computer. While it is hidden, as it is beside the
// tree view, a button on the top row brings it back (see App). A window too small for all the sidebars makes the least
// important narrower first (see utils/chromeLayout).
import { PanelLeftClose } from 'lucide-react';
import { showArgument } from '../../store/argumentSidebar';
import { useSidebarPrefs } from '../../store/sidebarPrefs';
import { readCanvasChrome, readSidebarLimits, useCanvasChrome, useSidebarLimits } from '../../utils/useCanvasChrome';
import { ArgumentTreeSection } from './ArgumentTreeSection';
import { SidebarEdge } from './SidebarEdge';

export function ArgumentTreeSidebar() {
  const width = useCanvasChrome().treeWidth;
  const maxWidth = useSidebarLimits().tree;
  const setWidth = useSidebarPrefs((s) => s.setTreeSidebarWidth);

  return (
    <aside
      aria-label="论证脉络侧栏"
      className="nokey"
      style={{
        position: 'relative',
        zIndex: 1,
        flex: 'none',
        width,
        height: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--sk-card)',
        borderRight: '0.5px solid var(--sk-border)',
      }}
    >
      {/* the same row as the documents sidebar's title: its button centres on the line the controls over the canvas do */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '24px 8px 9px 14px' }}>
        <span className="sk-text-tag" style={{ flex: 1, minWidth: 0, color: 'var(--sk-ink2)' }}>
          论证脉络
        </span>
        <button type="button" className="lib-icon-button" aria-label="收起论证脉络" title="收起论证脉络" onClick={() => showArgument(false)}>
          <PanelLeftClose size={16} aria-hidden />
        </button>
      </div>

      <ArgumentTreeSection />

      <SidebarEdge
        side="right"
        label="调整论证脉络宽度"
        width={width}
        maxWidth={maxWidth}
        readDrawn={() => readCanvasChrome().treeWidth}
        readLimit={() => readSidebarLimits().tree}
        setWidth={setWidth}
      />
    </aside>
  );
}
