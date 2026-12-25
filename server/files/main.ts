/**
 * `rig-files`: lets the site show the rig's files (/cosmo/rig) without being able to read them itself.
 * A separate process and user, read-only, no network: ~/nixos/modules/rig/site/files.nix.
 *
 *   RIG_FILES_SOCKET   where to listen
 *   RIG_FILES_PLACES   JSON [{ label, path, note? }]: the shortcuts at the top of the browser
 *
 * For local work on the page:
 *   RIG_FILES_SOCKET=.data/rig-files.sock node server/files/main.ts
 *   RIG_FILES_SOCKET=.data/rig-files.sock npm run dev
 */
import { chmodSync, rmSync } from 'node:fs';
import { createRigFilesServer } from '../../src/lib/server/rig/fsServer.ts';

const socket = process.env.RIG_FILES_SOCKET;
if (!socket) throw new Error('RIG_FILES_SOCKET is not set');
const places = JSON.parse(process.env.RIG_FILES_PLACES || '[{"label":"System","path":"/"}]');

rmSync(socket, { force: true });
const server = createRigFilesServer(places, (msg) => console.log(msg));
server.listen(socket, () => {
	chmodSync(socket, 0o660);
	console.log(`listening on ${socket}`);
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
	process.on(signal, () => {
		server.close(() => process.exit(0));
		server.closeAllConnections();
	});
}
