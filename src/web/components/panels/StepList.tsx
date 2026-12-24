// A list of steps, each with its mark: done (a green tick), under way (a turning mark in the primary colour), partly done
// (a warning mark), stopped (a danger mark), not yet (a dot); the words in the colour of the mark. The
// chat's steps while a message is answered use it.
import { Check, CircleAlert, Loader2 } from 'lucide-react';

export type StepState = 'waiting' | 'running' | 'done' | 'warning' | 'error';

export interface Step {
  id: string;
  label: string;
  state: StepState;
}

export const STEP_COLORS: Record<StepState, string> = { waiting: 'var(--sk-ink3)', running: 'var(--sk-primary)', done: 'var(--sk-success)', warning: 'var(--sk-warning)', error: 'var(--sk-danger)' };

/** The 16-wide mark before a step. */
export function StepMark({ state }: { state: StepState }) {
  return (
    <span aria-hidden style={{ width: 16, flex: 'none', display: 'inline-grid', placeItems: 'center' }}>
      {state === 'done' ? <Check size={14} /> : state === 'error' || state === 'warning' ? <CircleAlert size={14} /> : state === 'running' ? <Loader2 size={14} className="mx-spin" /> : '·'}
    </span>
  );
}

export function StepList({ steps, label }: { steps: Step[]; label?: string }) {
  return (
    <ol aria-label={label} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
      {steps.map((s) => (
        <li key={s.id} data-step={s.id} data-state={s.state} className="sk-text-caption" style={{ display: 'flex', alignItems: 'center', gap: 8, color: STEP_COLORS[s.state] }}>
          <StepMark state={s.state} />
          {s.label}
        </li>
      ))}
    </ol>
  );
}
