// Where the app window opens: where the user left it, as long as that place still exists.
// Pure geometry; desktop/main.ts reads and writes the saved state and passes the displays in.

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  width: number;
  height: number;
  /** Absent: let the system centre the window. */
  x?: number;
  y?: number;
  maximized: boolean;
}

export const MIN_WINDOW = { width: 960, height: 620 };
const DEFAULT_WINDOW = { width: 1440, height: 920 };

const isSize = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const isCoord = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), Math.max(min, max));

/**
 * The state to open the window with.
 * @param saved      what was written when the window last closed (anything: it is read from a file)
 * @param workAreas  the usable area of each connected display, the primary display first
 */
export function restoreWindowState(saved: unknown, workAreas: Rect[]): WindowState {
  const primary = workAreas[0] ?? { x: 0, y: 0, ...DEFAULT_WINDOW };
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<keyof WindowState, unknown>>;

  if (!isSize(s.width) || !isSize(s.height)) {
    return {
      width: Math.min(DEFAULT_WINDOW.width, primary.width),
      height: Math.min(DEFAULT_WINDOW.height, primary.height),
      maximized: false,
    };
  }

  const maximized = s.maximized === true;
  const wanted = { width: Math.max(s.width, MIN_WINDOW.width), height: Math.max(s.height, MIN_WINDOW.height) };

  // The display the window was on: the one that contains its centre.
  const home =
    isCoord(s.x) && isCoord(s.y)
      ? workAreas.find((a) => {
          const cx = (s.x as number) + (s.width as number) / 2;
          const cy = (s.y as number) + (s.height as number) / 2;
          return cx >= a.x && cx < a.x + a.width && cy >= a.y && cy < a.y + a.height;
        })
      : undefined;

  if (!home) {
    return { width: Math.min(wanted.width, primary.width), height: Math.min(wanted.height, primary.height), maximized };
  }
  const width = Math.min(wanted.width, home.width);
  const height = Math.min(wanted.height, home.height);
  return {
    x: clamp(s.x as number, home.x, home.x + home.width - width),
    y: clamp(s.y as number, home.y, home.y + home.height - height),
    width,
    height,
    maximized,
  };
}
