/** The two addresses, seen from the browser. The server's side: lib/server/auth/door.ts. */
export const PUBLIC_ORIGIN = 'https://peckhamr.com';

export const onTailnet = () => typeof window !== 'undefined' && location.hostname.endsWith('.ts.net');

/** For links that others get: they can't open the Tailscale address. */
export const publicOrigin = () => (typeof window === 'undefined' ? '' : onTailnet() ? PUBLIC_ORIGIN : location.origin);

/** A page that has to be loaded as a whole, because this device opens it at the other address. */
export const opensElsewhere = (path: string) => !onTailnet() && /^\/(cosmo(?!\/(k|capture)\/)|status)(\/|$)/.test(path) && /(?:^|;\s*)cosmo_door=tailnet/.test(document.cookie);
