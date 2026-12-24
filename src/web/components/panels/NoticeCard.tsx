// A card in the column at the top right of the canvas area: what it is about, and a button that closes
// it once there is nothing more to wait for.
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { NOTICE_WIDTH } from '../../utils/chromeLayout';
import { GlassSurface } from '../ui/GlassSurface';
import { IconButton } from './controls';

export interface NoticeCardProps {
  name: string;
  title: ReactNode;
  /** Shown when one stops on the title, which is cut where it is too long. */
  hint?: string;
  close: { label: string; act: () => void } | null;
  children?: ReactNode;
}

export function NoticeCard({ name, title, hint, close, children }: NoticeCardProps) {
  return (
    <GlassSurface
      solid
      role="status"
      aria-label={name}
      radius="info"
      className="mx-pop-in"
      style={{ width: NOTICE_WIDTH, maxWidth: '100%', boxSizing: 'border-box', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 6, pointerEvents: 'auto' }}
    >
      {/* as high as the close button, so the title does not move when it comes */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 32 }}>
        <span className="sk-text-tag" title={hint} style={{ flex: 1, color: 'var(--sk-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title}
        </span>
        {close ? (
          <IconButton label={close.label} onClick={close.act}>
            <X size={16} />
          </IconButton>
        ) : null}
      </div>
      {children}
    </GlassSurface>
  );
}
