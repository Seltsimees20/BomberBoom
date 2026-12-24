// Roughly where this computer is. Cloudflare, which serves the page, knows which of its data
// centers we are talking to. The page never sees an address or anything more precise.

export interface Whereabouts {
  center: string;
  country: string;
}

export async function whereAmI(): Promise<Whereabouts> {
  try {
    const text = await (await fetch('/cdn-cgi/trace', { cache: 'no-store' })).text();
    const read = (key: string) => new RegExp(`^${key}=(\\w+)\\s*$`, 'm').exec(text)?.[1] ?? '';
    return { center: read('colo'), country: read('loc') };
  } catch {
    return { center: '', country: '' };
  }
}
