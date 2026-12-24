// Finds out whether this network lets browsers connect to each other directly.

/**
 * open: should work with everybody.
 * strict: this network shows a different door to everyone, so some direct connections fail.
 * blocked: nothing outside this network can be reached this way.
 */
export type Reach = 'open' | 'strict' | 'blocked';

const TIME = 5000;

export async function checkReach(): Promise<Reach> {
  // Ask two public services what our address looks like from outside.
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }],
  });
  try {
    pc.createDataChannel('check');
    const ports = new Map<string, Set<number>>();
    await new Promise<void>((done) => {
      setTimeout(done, TIME);
      pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && done();
      pc.onicecandidate = ({ candidate }) => {
        if (candidate?.type !== 'srflx' || !candidate.port) return;
        const from = candidate.foundation ?? '';
        ports.set(from, (ports.get(from) ?? new Set()).add(candidate.port));
      };
      void pc.createOffer().then((offer) => pc.setLocalDescription(offer));
    });
    if (ports.size === 0) return 'blocked';
    return [...ports.values()].some((seen) => seen.size > 1) ? 'strict' : 'open';
  } finally {
    pc.close();
  }
}
