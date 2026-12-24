// The small plus at the corner of a page or a box: pointed at, or pressed, it shows what can be made there. The first of
// them comes up right under the pointer, so that one press makes it.
import { Plus as Sign } from 'lucide-react';
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { GlassSurface } from '../ui/GlassSurface';
import { ActionButton, type Action } from './Action';

export function Plus({ label, makings }: { label: string; makings: Action[] }) {
  const [open, setOpen] = useState(false);
  /** Used: it stays shut until the pointer has gone and comes again. */
  const [used, setUsed] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const sign = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) row.current?.querySelector('button')?.focus();
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open) return;
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    setOpen(false);
    sign.current?.focus();
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
  };
  return (
    <div role="group" aria-label={label} className="mx-plus nodrag nopan" data-open={open} data-used={used} onKeyDown={onKeyDown} onBlur={onBlur} onPointerLeave={() => setUsed(false)} onDoubleClick={(e) => e.stopPropagation()}>
      <button ref={sign} type="button" className="mx-plus-sign" aria-label={label} aria-expanded={open} onClick={() => setOpen(true)}><Sign size={14} aria-hidden /></button>
      <div ref={row} className="mx-plus-row">
        <GlassSurface solid radius="input" shadow="pill" className="mx-actions">
          {makings.map((making) => (
            <ActionButton
              key={making.name}
              action={{
                ...making,
                act: () => {
                  setOpen(false);
                  setUsed(true);
                  making.act();
                },
              }}
            />
          ))}
        </GlassSurface>
      </div>
    </div>
  );
}
