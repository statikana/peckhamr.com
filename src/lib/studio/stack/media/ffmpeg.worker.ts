/**
 * One run of ffmpeg, then it's over: the worker is thrown away afterwards. That gives all its memory back,
 * and a run can't be the one that breaks the next. The files are read from where they are, never copied in.
 */
import create from '@ffmpeg/core';

export interface Order {
	core: WebAssembly.Module;
	args: string[];
	inputs: Array<{ name: string; data: Blob }>;
	files: Map<string, string | Uint8Array>;
	out?: string;
	/** What comes back when it can't be done counts too. */
	asks?: boolean;
}
export type FromFfmpeg = { at: number } | { lines: string[]; out?: Uint8Array<ArrayBuffer>; failed: boolean };

const scope = self as unknown as { postMessage(message: FromFfmpeg, give: Transferable[]): void; onmessage: (e: MessageEvent<Order>) => void };
scope.onmessage = async ({ data }) => {
	const lines: string[] = [];
	const say = (m: FromFfmpeg, give: Transferable[] = []) => scope.postMessage(m, give);
	try {
		const core = await create({
			instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance) => void) => {
				void WebAssembly.instantiate(data.core, imports).then(done);
				return {};
			}
		});
		core.setLogger(({ message }: { message: string }) => {
			const [, h, m, s] = /\btime=(\d+):(\d+):([\d.]+)/.exec(message) ?? [];
			if (s) say({ at: +h * 3600 + +m * 60 + +s });
			else lines.push(message);
		});
		core.FS.mkdir('/in');
		core.FS.mkdir('/fonts');
		core.FS.mount(core.FS.filesystems.WORKERFS, { blobs: data.inputs }, '/in');
		for (const [name, text] of data.files) core.FS.writeFile(name, text);
		core.exec('-hide_banner', '-stats_period', '0.25', ...data.args);
		const failed = core.ret !== 0 && !data.asks;
		const out: Uint8Array<ArrayBuffer> | undefined = failed || !data.out ? undefined : core.FS.readFile(data.out);
		say({ lines, out, failed }, out ? [out.buffer] : []);
	} catch (err) {
		lines.push(String(err));
		say({ lines, failed: true });
	}
};
