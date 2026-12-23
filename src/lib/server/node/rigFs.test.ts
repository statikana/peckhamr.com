import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, open, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createRigFilesServer } from './rigFsServer.ts';
import { cleanPath, isSecret, list, nameMatcher, openable, RigFsError, search, sizes } from './rigFs.ts';
import { zipStream } from './zipStream.ts';

let dir: string;
let sock: string;
let server: ReturnType<typeof createRigFilesServer>;

before(async () => {
	dir = await mkdtemp(join(tmpdir(), 'rigfs-'));
	await mkdir(join(dir, 'games/half life'), { recursive: true });
	await mkdir(join(dir, 'empty'));
	await mkdir(join(dir, '.ssh'));
	await mkdir(join(dir, 'locked'));
	await writeFile(join(dir, 'games/readme.txt'), 'hello rig');
	await writeFile(join(dir, 'games/half life/save.dat'), Buffer.alloc(3000, 7));
	await writeFile(join(dir, 'games/half life/página.html'), '<script>1</script>');
	await writeFile(join(dir, '.env'), 'KEY=1');
	await writeFile(join(dir, '.ssh/id_ed25519'), 'private');
	await writeFile(join(dir, 'locked/x'), 'x');
	await chmod(join(dir, 'locked'), 0);
	await symlink('games', join(dir, 'link-to-games'));
	await symlink('/proc/self/environ', join(dir, 'sneaky'));
	await symlink('.env', join(dir, 'innocent.txt'));
	await symlink('loop', join(dir, 'loop'));
	execFileSync('mkfifo', [join(dir, 'pipe')]);
	sock = join(dir, 'rig.sock');
	server = createRigFilesServer([{ label: 'Test', path: dir }, { label: 'Gone', path: join(dir, 'nope') }]);
	await new Promise<void>((r) => server.listen(sock, r));
});
after(async () => {
	server.close();
	await chmod(join(dir, 'locked'), 0o700);
	await rm(dir, { recursive: true });
});

function get(path: string, params: Array<[string, string]> = [], headers = {}): Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }> {
	return new Promise((resolve, reject) => {
		request({ socketPath: sock, path: `${path}?${new URLSearchParams(params)}`, headers, agent: false }, async (res) => {
			const c: Buffer[] = [];
			try {
				for await (const x of res) c.push(x as Buffer);
				resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(c) });
			} catch (err) {
				reject(err);
			}
		})
			.on('error', reject)
			.end();
	});
}
const ndjson = (b: Buffer) => b.toString().trim().split('\n').map((l) => JSON.parse(l));
const status = (n: number) => (e: unknown) => e instanceof RigFsError && e.status === n;
async function all<T>(g: AsyncGenerator<T>): Promise<T[]> {
	const out: T[] = [];
	for await (const x of g) out.push(x);
	return out;
}

test('cleanPath resolves dots and refuses relative paths and NULs', () => {
	assert.equal(cleanPath('/a//b/../c/'), '/a/c');
	assert.equal(cleanPath('/../../etc'), '/etc');
	assert.throws(() => cleanPath('etc'), status(400));
	assert.throws(() => cleanPath('/a\0b'), status(400));
	assert.throws(() => cleanPath(null), status(400));
});

test('a listing shows everything, and marks what stays closed', async () => {
	const { entries } = await list(dir);
	const by = Object.fromEntries(entries.map((e) => [e.name, e]));
	assert.equal(by.games.type, 'dir');
	assert.equal(by['.env'].locked, 'secret');
	assert.equal(by['.ssh'].locked, 'secret');
	assert.deepEqual([by['link-to-games'].type, by['link-to-games'].dir, by['link-to-games'].target], ['link', true, 'games']);
	assert.equal(by.pipe.type, 'other');
	assert.equal(by.loop.locked, 'permission');
	if (process.getuid?.() !== 0) assert.equal(by.locked.locked, 'permission');
});

test('kernel folders and secrets stay closed, also through links', async () => {
	for (const p of ['/proc/self/environ', '/proc', '/dev/zero', '/sys/kernel', '/run', `${dir}/sneaky`]) await assert.rejects(openable(p), status(403), p);
	for (const p of ['.env', 'innocent.txt', '.ssh', '.ssh/id_ed25519', 'games/../.env']) await assert.rejects(openable(`${dir}/${p}`), status(403), p);
	await assert.rejects(openable(`${dir}/nope`), status(404));
	await assert.rejects(openable(`${dir}/loop`), status(400));
	const res = await get('/file', [['path', `${dir}/innocent.txt`]]);
	assert.equal(res.status, 403);
	assert.ok(!res.body.includes('KEY='));
});

test('sign-ins and hives on Windows disks stay closed, whatever the case', () => {
	const u = '/mnt/windows/Users/ryan';
	for (const p of [
		`${u}/AppData/Local/Google/Chrome/User Data/Default/Login Data`, `${u}/AppData/Local/Google/Chrome/USER DATA/x`, `${u}/AppData/Roaming/Mozilla/Firefox/Profiles/a/key4.db`,
		`${u}/AppData/Roaming/discord/Local Storage/leveldb/1.ldb`, `${u}/AppData/Roaming/Microsoft/Protect/x`, `${u}/NTUSER.DAT`, `${u}/ntuser.dat.LOG1`, `${u}/.aws/credentials`,
		`${u}/.docker/config.json`, `${u}/.node_repl_history`, '/mnt/windows/Windows/System32/config/SAM', '/mnt/windows/pagefile.sys', '/mnt/windows/hiberfil.sys',
		'/mnt/steam/launchers/Steam/config/loginusers.vdf', `${u}/AppData/Local/Roblox/LocalStorage/RobloxCookies.dat`, `${u}/AppData/Local/EpicGamesLauncher/Saved/webcache_4430/x`, `${u}/AppData/Local/Roblox/UniversalApp/WebView2/EBWebView/Default/x`,
		'/home/ryan/.config/gh/hosts.yml', '/home/ryan/.config/sops/age/keys.txt', '/x/.bash_history'
	]) assert.equal(isSecret(p), true, p);
	for (const p of [
		`${u}/Documents/taxes.pdf`, `${u}/AppData/Roaming/.minecraft/saves/World/level.dat`, `${u}/AppData/LocalLow/Team Cherry/Hollow Knight/user1.dat`, `${u}/Saved Games/x`,
		`${u}/AppData/LocalLow/Unknown Worlds/Subnautica/Subnautica/SavedGames/slot0000/gameinfo.json`, '/mnt/steam/SteamLibrary/steamapps/common/X/sessions.txt',
		'/home/ryan/obsidian/umich/Vault/a.md', '/mnt/code/experiments/network/x.py', '/mnt/steam/SteamLibrary/steamapps/appmanifest_1.acf', '/etc/nixos'
	]) assert.equal(isSecret(p), false, p);
});

test('a short name that no listing shows is refused; a real one with ~ is fine', async () => {
	await writeFile(join(dir, 'draft~1.txt'), 'mine');
	assert.equal(await openable(`${dir}/draft~1.txt`), `${dir}/draft~1.txt`);
	await assert.rejects(openable(`${dir}/GAMES~1`), status(404));
	await rm(join(dir, 'draft~1.txt'));
});

test('files: whole, ranges, and things that are not files', async () => {
	const p: [string, string] = ['path', `${dir}/games/readme.txt`];
	const whole = await get('/file', [p]);
	assert.deepEqual([whole.status, whole.body.toString(), whole.headers['content-length']], [200, 'hello rig', '9']);
	const part = await get('/file', [p], { range: 'bytes=6-' });
	assert.deepEqual([part.status, part.body.toString(), part.headers['content-range']], [206, 'rig', 'bytes 6-8/9']);
	assert.equal((await get('/file', [p], { range: 'bytes=-3' })).body.toString(), 'rig');
	assert.equal((await get('/file', [p], { range: 'bytes=0-99999' })).body.toString(), 'hello rig');
	assert.equal((await get('/file', [p], { range: 'bytes=50-' })).status, 416);
	assert.equal((await get('/file', [['path', `${dir}/games`]])).status, 400);
	assert.equal((await get('/file', [['path', `${dir}/pipe`]])).status, 400); // and doesn't hang
});

test('search: nearest first, patterns, hidden files only when asked', async () => {
	const names = async (q: string, hidden = false) => (await all(search(dir, q, hidden))).flatMap((l) => ('hit' in l ? [l.hit.name] : []));
	assert.deepEqual(await names('life half'), ['half life']);
	assert.deepEqual((await names('*.txt')).sort(), ['innocent.txt', 'readme.txt']);
	assert.deepEqual(await names('env'), []);
	assert.ok(!(await names('id_', true)).length);
	assert.equal(nameMatcher('a?c.(x)*')('ABC.(x)yz'), true);
	await assert.rejects(all(search(dir, '  ', false)), status(400));
	const over = ndjson((await get('/search', [['path', dir], ['q', 'readme']])).body);
	assert.equal(over[0].hit.path, `${dir}/games/readme.txt`);
	assert.equal(over.at(-1).done, true);
});

test('sizes: per folder and in total, with unreadable folders counted', async () => {
	const lines = (await all(sizes(dir))).filter((l) => !('partial' in l));
	const games = lines.find((l) => 'name' in l && l.name === 'games');
	assert.deepEqual([games?.bytes, games?.files], [3000 + 9 + 18, 3]);
	const inner = (await all(sizes(`${dir}/games`))).at(-1);
	assert.deepEqual([inner?.bytes, inner?.files], [3027, 3]);
	if (process.getuid?.() !== 0) assert.equal(lines.at(-1)?.skipped, 1);
});

test('walks stop when told to', async () => {
	const stop = new AbortController();
	stop.abort();
	await assert.rejects(all(sizes(`${dir}/games/..`, stop.signal)), { name: 'AbortError' });
	await assert.rejects(all(search(dir, 'x', false, stop.signal)), { name: 'AbortError' });
});

test('places: missing ones are offline', async () => {
	const { places } = JSON.parse((await get('/places')).body.toString());
	assert.deepEqual(places.map((p: { online: boolean }) => p.online), [true, false]);
});

function python(script: string, ...args: string[]): string | null {
	try {
		return execFileSync('python3', ['-c', script, ...args], { encoding: 'utf8' }).trim();
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw err;
	}
}

test('zip: opens in another zip reader, leaves out secrets and says so', async (t) => {
	const res = await get('/zip', [['path', `${dir}/games`], ['path', `${dir}/empty`], ['path', `${dir}/link-to-games`]]);
	assert.equal(res.status, 200);
	const file = join(dir, 'out.zip');
	await writeFile(file, res.body);
	const names = python('import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print("\\n".join(z.namelist()))', file);
	await rm(file);
	if (names === null) return t.skip('no python3');
	assert.deepEqual(names.split('\n').sort(), [
		'empty/', 'games/', 'games/half life/', 'games/half life/página.html', 'games/half life/save.dat', 'games/readme.txt',
		'link-to-games/', 'link-to-games/half life/', 'link-to-games/half life/página.html', 'link-to-games/half life/save.dat', 'link-to-games/readme.txt'
	]);
	const whole = await get('/zip', [['path', dir]]);
	assert.ok(whole.body.includes('LEFT OUT.txt') && whole.body.includes(`${dir}/.env`) && !whole.body.includes('KEY=1'));
	assert.equal((await get('/zip', [['path', `${dir}/.ssh`]])).status, 403);
	assert.equal((await get('/zip')).status, 400);
});

test('zip64: a file over 4 GB, and one after it', async (t) => {
	const big = join(dir, 'big.bin');
	const size = 2 ** 32 + 5;
	const fh = await open(big, 'w');
	await fh.truncate(size); // sparse
	await fh.close();
	const out = join(dir, 'big.zip');
	const w = await open(out, 'w');
	try {
		const small = { path: join(dir, 'games/readme.txt'), size: 9 };
		let pos = 0;
		for await (const chunk of zipStream([{ name: 'big.bin', mtime: Date.now(), file: { path: big, size } }, { name: 'after.txt', mtime: Date.now(), file: small }])) {
			// Skip writing the zeros so the test file stays sparse too.
			if (chunk.length < 1 << 19) await w.write(chunk, 0, chunk.length, pos);
			pos += chunk.length;
		}
		await w.truncate(pos);
		await w.close();
		const got = python('import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print([(i.filename,i.file_size) for i in z.infolist()], z.read("after.txt"))', out);
		if (got === null) return t.skip('no python3');
		assert.equal(got, `[('big.bin', ${size}), ('after.txt', 9)] b'hello rig'`);
	} finally {
		await rm(big, { force: true });
		await rm(out, { force: true });
	}
});

test('the helper only reads', async () => {
	const code = (await readFile(new URL('./rigFs.ts', import.meta.url), 'utf8')) + (await readFile(new URL('./rigFsServer.ts', import.meta.url), 'utf8'));
	assert.doesNotMatch(code, /\b(writeFile|unlink|rename|mkdir|rm|createWriteStream|truncate|chmod|O_WRONLY|O_RDWR)\b/);
});
