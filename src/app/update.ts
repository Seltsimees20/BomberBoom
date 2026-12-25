// Phones keep pages open for days, and two people with different versions of the game cannot
// play together. So a page that is just sitting there loads a newer version by itself.

const SEEN = 'bomberboom.version';
/** With a very slow connection the old version may start again, see public/sw.js. Then there is another try
 *  after this long, in milliseconds. */
const RETRY = 5 * 60_000;

/** The name of the program file changes with every version. */
const program = (page: Document) => page.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null;

/** Reloads the page if a newer version is online. */
export async function loadNewerVersion() {
  try {
    const answer = await fetch(location.pathname, { cache: 'no-store' });
    if (!answer.ok) return;
    const latest = program(new DOMParser().parseFromString(await answer.text(), 'text/html'));
    if (!latest || latest === program(document)) return;
    // Not again and again, in case something in between keeps serving the old one.
    const [version, time] = (sessionStorage.getItem(SEEN) ?? '').split(' ');
    if (version === latest && Date.now() - Number(time) < RETRY) return;
    sessionStorage.setItem(SEEN, `${latest} ${Date.now()}`);
    location.reload();
  } catch {
    // offline: next time
  }
}
