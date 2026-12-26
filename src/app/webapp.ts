// The game as an app of its own: installing it, and starting it without internet.

import { useSyncExternalStore } from 'react';
import { SITE_SOUNDS } from '../audio/audio';
import { Store } from './store';

// --- Without internet ---------------------------------------------------------------
//
// public/sw.js answers from a cache when the network does not. What is in there comes from here: as soon as a
// new version runs, everything that belongs to it.

const CACHE = 'bomberboom ';

/** Everything that this page has loaded, or still may: the program, styles, fonts, icons and sound files. */
function ownFiles() {
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[href]')].map((link) => link.href);
  const fonts = [...document.styleSheets].flatMap((sheet) =>
    [...sheet.cssRules].flatMap((rule) => {
      // The first one is the best one, and every browser from the last ten years takes that.
      const [, url] = rule instanceof CSSFontFaceRule ? (/url\("?([^")]+)/.exec(rule.style.getPropertyValue('src')) ?? []) : [];
      return url ? [new URL(url, sheet.href ?? location.href).href] : [];
    }),
  );
  return [...new Set([...links, ...fonts, ...Object.values(SITE_SOUNDS)])].filter((url) => new URL(url).origin === location.origin);
}

async function store() {
  const program = document.querySelector<HTMLScriptElement>('script[type="module"][src]');
  if (!program) return;
  const name = CACHE + program.src;
  const cache = await caches.open(name);
  if (await cache.match('./')) return;
  await cache.addAll([program.src, ...ownFiles()]);
  // The page itself comes last: once it is there, nothing is missing. If it is another version by now, that
  // one will do this.
  const answer = await fetch('./', { cache: 'no-cache' });
  const page = await answer.text();
  if (!answer.ok || !page.includes(program.getAttribute('src')!)) return;
  await cache.put('./', new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
  for (const old of await caches.keys()) if (old.startsWith(CACHE) && old !== name) await caches.delete(old);
}

/** If something gets lost on the way: how many more times to try, and how long to wait for that, in milliseconds. */
const TRIES = 4;
const NEXT_TRY = 15_000;

/** From now on the game starts without internet, too. */
export async function prepareForOffline(tries = TRIES) {
  if (!('serviceWorker' in navigator)) return;
  try {
    // Neither waits for the other: now and then a browser takes very long for the first one.
    await Promise.all([navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }), store()]);
    // An installed app may ask the browser never to throw away what it has stored.
    if (matchMedia('(display-mode: standalone)').matches) await navigator.storage?.persist?.();
  } catch {
    // Until then it works online, as always.
    if (tries > 1) setTimeout(() => void prepareForOffline(tries - 1), NEXT_TRY);
  }
}

const watchConnection = (changed: () => void) => {
  addEventListener('online', changed);
  addEventListener('offline', changed);
  return () => {
    removeEventListener('online', changed);
    removeEventListener('offline', changed);
  };
};

/** False when there is certainly no internet. */
export const useIsOnline = () => useSyncExternalStore(watchConnection, () => navigator.onLine);

// --- Installing ---------------------------------------------------------------------

/** What Chrome gives a page that can be installed. Every one of them works once. */
interface Offer extends Event {
  prompt(): Promise<unknown>;
}

/** Null while there is nothing to install: it is installed already, or this browser does it in its own way. */
export const installer = new Store<{ offer: Offer | null }>({ offer: null });

addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // there is a button for it
  installer.update({ offer: e as Offer });
});
addEventListener('appinstalled', () => installer.update({ offer: null }));

export function install() {
  const { offer } = installer.get();
  installer.update({ offer: null });
  void offer?.prompt().catch(() => {});
}
