// Browsers slow down timers in tabs you are not looking at, which would freeze the game for
// everyone if the host switches tabs. Timers in a worker keep running, so the beat comes from there.

const SOURCE = 'let t; onmessage = (e) => { clearInterval(t); if (e.data) t = setInterval(() => postMessage(0), e.data); };';

/** Calls back about every `interval` milliseconds, also in the background. Returns a stop function. */
export function every(interval: number, run: () => void): () => void {
  let worker: Worker;
  const url = URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' }));
  try {
    worker = new Worker(url);
  } catch {
    const timer = setInterval(run, interval);
    return () => clearInterval(timer);
  }
  worker.onmessage = run;
  worker.postMessage(interval);
  return () => {
    worker.terminate();
    URL.revokeObjectURL(url);
  };
}
