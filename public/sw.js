// Lets the game start without internet. The page puts everything it needs into a cache, see
// src/app/webapp.ts. This only takes it out again.

/** How long the network has to answer before the game starts from the cache, in milliseconds. */
const PATIENCE = 4000;

const HOME = new URL('./', location.href);

addEventListener('install', () => skipWaiting());
addEventListener('activate', (event) => event.waitUntil(clients.claim()));

addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== HOME.origin) return;
  if (request.mode === 'navigate') {
    if (url.pathname === HOME.pathname) event.respondWith(page(request));
    return;
  }
  // Scripts, styles, fonts and pictures. Not what the game asks for by itself: for example whether there is a
  // newer version, or whether the relay answers.
  if (request.destination) event.respondWith(file(request));
});

/** The newest version there is. Without internet, or if it is too slow, the last one that was here. */
async function page(request) {
  const network = fetch(request);
  network.catch(() => {}); // dealt with below
  const late = new Promise((resolve) => setTimeout(resolve, PATIENCE));
  const answer = await Promise.race([network, late]).catch(() => undefined);
  if (answer && (answer.ok || answer.type === 'opaqueredirect')) return answer;
  return (await stored(HOME)) ?? network;
}

/** The names of all other files change with what is in them, so the cache is always right. */
const file = async (request) => (await stored(request)) ?? fetch(request);

const stored = (request) => caches.match(request).catch(() => undefined);
