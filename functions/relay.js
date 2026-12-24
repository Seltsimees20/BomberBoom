// https://<your game>/relay is the door to relay/worker.js. This runs on Cloudflare, not in the
// browser.
//
// Asked like a page, it says whether there is a relay. Asked for a WebSocket, it leads to
//   /relay?room=<long random name both players know>&side=<host or guest>   a room for two
//   /relay                                                                  the notice board

export function onRequestGet({ request, env }) {
  const { host, searchParams } = new URL(request.url);
  if (request.headers.get('upgrade') !== 'websocket') {
    return Response.json({ relay: Boolean(env.ROOMS) }, { headers: { 'cache-control': 'no-store' } });
  }
  if (!env.ROOMS) return new Response('No relay', { status: 404 });
  // Browsers always say which site they are on. Other sites have to bring their own relay.
  const site = request.headers.get('origin') ?? '';
  if (site.replace(/^https?:\/\//, '') !== host) return new Response('Only for the game itself', { status: 403 });

  const room = searchParams.get('room');
  if (room === null) return env.BOARDS.get(env.BOARDS.idFromName('main')).fetch(request);
  if (!/^[a-z0-9]{16,40}$/.test(room)) return new Response('Room missing', { status: 400 });
  return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
}
