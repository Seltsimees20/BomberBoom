// Phones keep pages open for days, and two people with different versions of the game cannot
// play together. So a page that is just sitting there loads a newer version by itself.

const SEEN = 'bomberboom.version';

/** The name of the program file changes with every version. */
const program = (page: Document) => page.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null;

/** Reloads the page if a newer version is online. */
export async function loadNewerVersion() {
  try {
    const answer = await fetch(location.pathname, { cache: 'no-store' });
    if (!answer.ok) return;
    const latest = program(new DOMParser().parseFromString(await answer.text(), 'text/html'));
    if (!latest || latest === program(document)) return;
    // Once per version, in case something in between keeps serving the old one.
    if (sessionStorage.getItem(SEEN) === latest) return;
    sessionStorage.setItem(SEEN, latest);
    location.reload();
  } catch {
    // offline: next time
  }
}
