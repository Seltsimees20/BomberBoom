// The buttons on the screen of a phone or tablet: which ones there are, and where somebody wants to have them.

/** Phones and tablets, whose game gets thumb pads and touch buttons. */
export const isTouch = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;

export const THUMB_BUTTONS = ['move', 'look', 'fire', 'second', 'take', 'prev', 'next', 'walk'] as const;
export type ThumbButton = (typeof THUMB_BUTTONS)[number];

/** Where the middle of a button is, in CSS pixels from the left and the top edge of the screen. Less than zero: from the right
 *  and the bottom one. So a button stays under the thumb when the screen gets a little higher or wider, which it does whenever
 *  the browser hides its bars. */
export interface Place {
  x: number;
  y: number;
  /** How wide and high it is. */
  size: number;
  isHidden?: boolean;
}

/** Those that somebody has moved. All others are where they usually are on such a screen. */
export type Moved = Partial<Record<ThumbButton, Place>>;

export type Turn = 'upright' | 'sideways';

export interface TouchSettings extends Record<Turn, Moved> {
  /** From how much you see of them, 0 to 1. */
  opacity: number;
  /** Sideways the board fills the screen, and the buttons are on it. */
  isOver: boolean;
}

export const DEFAULT_TOUCH: TouchSettings = { upright: {}, sideways: {}, opacity: 1, isOver: false };

export const BUTTON_SIZE = { min: 32, max: 260 };
export const LEAST_OPACITY = 0.25;
/** Without these nobody can play. */
export const isNeeded = (button: ThumbButton) => button === 'move' || button === 'fire';

const isWithin = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && value >= min && value <= max;

function readMoved(value: unknown): Moved {
  const saved = (value ?? {}) as Record<string, Partial<Place> | undefined>;
  return Object.fromEntries(
    THUMB_BUTTONS.flatMap((button) => {
      const { x, y, size, isHidden } = saved[button] ?? {};
      if (!isWithin(x, -5000, 5000) || !isWithin(y, -5000, 5000) || !isWithin(size, BUTTON_SIZE.min, BUTTON_SIZE.max)) return [];
      return [[button, { x, y, size, ...(isHidden === true && !isNeeded(button) && { isHidden }) }]];
    }),
  );
}

export function readTouch(value: unknown): TouchSettings {
  const saved = (value ?? {}) as Partial<TouchSettings>;
  return {
    upright: readMoved(saved.upright),
    sideways: readMoved(saved.sideways),
    opacity: isWithin(saved.opacity, LEAST_OPACITY, 1) ? saved.opacity : DEFAULT_TOUCH.opacity,
    isOver: saved.isOver === true,
  };
}
