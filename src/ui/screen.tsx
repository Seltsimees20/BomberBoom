// Fitting menus to the window, and full screen.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isTouch } from './TouchPad';

export const canFullscreen = document.fullscreenEnabled === true;

export function toggleFullscreen() {
  const change = document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  change.catch(() => {}); // the browser said no: then the window stays as it is
}

const limit = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

function useWindow<T>(read: () => T): T {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const update = () => setValue(read);
    update();
    addEventListener('resize', update);
    return () => removeEventListener('resize', update);
  }, []);
  return value;
}

/** For pop-ups and covers: 1 on an ordinary laptop, more on a big monitor. */
export const useWindowScale = () =>
  useWindow(() => (isTouch ? 1 : limit(Math.min(innerWidth / 1400, innerHeight / 820), 0.8, 3)));

/** A phone, or a window that has no more space than one. */
export const useIsSmall = () => useWindow(() => innerWidth < 1000 || innerHeight <= 480);

/** Menus are drawn for a window with this much room, and then scaled to fill yours. */
const WIDTH = 1120;
/** Some have another column for windows that are much wider than they are high. */
const WIDE = 1400;
const WALL = 28;
const MARGIN = 14;
/** Phones and narrow windows get the same menus in one column, to scroll through. */
const NARROW = 760;

interface ArenaProps {
  /** What the menu normally needs. Only a longer one makes everything smaller. */
  height: number;
  isWide?: boolean;
  /** For something to read: it never gets smaller, and you scroll through it. */
  isLong?: boolean;
  children: ReactNode;
}

export function Arena({ height, isWide = false, isLong = false, children }: ArenaProps) {
  const [width, room] = useWindow(() => `${innerWidth} ${innerHeight}`).split(' ').map(Number);
  const flat = isTouch || width < NARROW;
  const isFree = flat || isLong;
  const full = isWide && width >= 1100 && width > room * 1.3 ? WIDE : WIDTH;
  const content = useRef<HTMLDivElement>(null);
  const [needed, setNeeded] = useState(height);
  useLayoutEffect(() => {
    if (!content.current) return;
    const observer = new ResizeObserver(() => setNeeded(content.current!.offsetHeight));
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [isFree]);

  const around = 2 * (WALL + MARGIN);
  if (isFree) {
    // Unlike what is below, this keeps things in place that stay at the top while the rest scrolls.
    const zoom = flat ? 1 : limit(Math.min(width / (full + around), room / (height + around)), 1, 3);
    return (
      <div className={`arena grid px-3 ${isLong ? 'content-start justify-items-center py-3' : 'place-items-center py-6'}`} style={{ zoom, minHeight: `${100 / zoom}dvh` }}>
        {isLong ? (
          <div className="w-full" style={{ maxWidth: full }}>
            {children}
          </div>
        ) : (
          children
        )}
      </div>
    );
  }
  const k = limit(Math.min(width / (full + around), room / (needed + around)), 0.62, 3);
  return (
    <div className="arena grid place-items-center" style={{ borderWidth: WALL * k, borderImageWidth: `${WALL * k}px`, backgroundSize: `${WALL * k}px ${WALL * k}px` }}>
      <div style={{ width: full * k, height: needed * k }}>
        <div ref={content} className="fit grid" style={{ width: full, minHeight: height, transform: `scale(${k})`, transformOrigin: '0 0' }}>
          {children}
        </div>
      </div>
    </div>
  );
}
