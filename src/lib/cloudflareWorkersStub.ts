// Stand-in for `cloudflare:workers` in self-hosted (Node) builds, where there is no Workers env:
// code that tries it (src/lib/server/cf.ts, src/lib/courses/loader.ts) falls back to its
// other sources. Outside src/lib/server because the course loader also runs in the browser.
export const env: Record<string, unknown> = {};
export default { env };
