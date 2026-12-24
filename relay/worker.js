// The part of BomberBoom that runs on Cloudflare instead of in the browser. It stores nothing,
// it only passes on what one player sends to the others:
//
//  - Room is the relay. Two browsers meet here whose networks refuse to connect them directly.
//    Whatever one of them sends, the other one gets.
//  - Board is a notice board for usernames, invites and the game search. Everybody listens to
//    the topics they care about. The public services in src/net/mailbox.ts do the same job.
//
// Players come in through functions/relay.js. scripts/publish.sh puts all of it online.

import { DurableObject } from 'cloudflare:workers';

const OPEN = 1;
const OTHER = { host: 'guest', guest: 'host' };

/** Ends a connection from our side too, once the player has hung up. */
function hangUp(socket, code) {
  try {
    socket.close(code === 1005 || code === 1006 ? 1000 : code);
  } catch {
    // closed already
  }
}

export class Room extends DurableObject {
  /** The connection of the host or the guest, if they are here. */
  find(side) {
    return this.ctx.getWebSockets(side).findLast((socket) => socket.readyState === OPEN);
  }

  fetch(request) {
    const side = new URL(request.url).searchParams.get('side');
    if (!OTHER[side]) return new Response('Side missing', { status: 400 });
    // The same one again, for example after changing networks: the new connection counts.
    this.find(side)?.close(4000, 'Replaced');
    const [theirs, ours] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(ours, [side]);
    const other = this.find(OTHER[side]);
    if (other) for (const socket of [ours, other]) socket.send('together');
    return new Response(null, { status: 101, webSocket: theirs });
  }

  webSocketMessage(socket, data) {
    const [side] = this.ctx.getTags(socket);
    this.find(OTHER[side])?.send(data);
  }

  webSocketClose(socket, code) {
    hangUp(socket, code);
  }
}

/** Topics one player can listen to at the same time. */
const MAX_TOPICS = 8;

export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Answers "are you still there?" without waking up, which costs nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  fetch() {
    const [theirs, ours] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(ours);
    ours.serializeAttachment([]);
    return new Response(null, { status: 101, webSocket: theirs });
  }

  /**
   * Text "+topic" starts listening to a topic and "-topic" stops. The answer is the same text.
   * Bytes go to everybody who listens: the length of the topic, the topic, and any content.
   */
  webSocketMessage(socket, data) {
    if (typeof data === 'string') {
      const topic = data.slice(1);
      const topics = socket.deserializeAttachment().filter((t) => t !== topic);
      if (data[0] === '+') topics.push(topic);
      socket.serializeAttachment(topics.slice(-MAX_TOPICS));
      socket.send(data);
      return;
    }
    const topic = new TextDecoder().decode(new Uint8Array(data, 1, new Uint8Array(data)[0]));
    for (const other of this.ctx.getWebSockets()) {
      if (other.readyState === OPEN && other.deserializeAttachment()?.includes(topic)) other.send(data);
    }
  }

  webSocketClose(socket, code) {
    hangUp(socket, code);
  }
}

export default { fetch: () => new Response('The BomberBoom relay. Nothing to see here.') };
