// One of the colours, in the row of buttons beside what is picked.
import type { ColorFamily } from '../../../shared/types';
import { COLOR_LABELS, familyVar } from '../shared/colors';

interface ColorDotsProps {
  label: string;
  colors: readonly ColorFamily[];
  value: ColorFamily | null;
  /** What a colour is called, where it means something. */
  nameOf?: (c: ColorFamily) => string;
  onPick: (c: ColorFamily) => void;
}

export function ColorDots({ label, colors, value, nameOf = (c) => COLOR_LABELS[c], onPick }: ColorDotsProps) {
  return (
    <div role="radiogroup" aria-label={label} className="mx-dots">
      {colors.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={c === value} aria-label={nameOf(c)} title={nameOf(c)} onClick={() => c !== value && onPick(c)} style={{ color: familyVar(c, 'solid') }}>
          <span />
        </button>
      ))}
    </div>
  );
}
