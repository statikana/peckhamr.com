<script lang="ts">
	import { onDestroy } from 'svelte';
	let { onfile, onerror }: { onfile: (file: File, seconds: number) => void; onerror: (message: string) => void } = $props();

	let recorder: MediaRecorder | null = null;
	let recording = $state(false);
	let seconds = $state(0);
	let timer: ReturnType<typeof setInterval> | undefined;

	async function start() {
		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			const parts: Blob[] = [];
			const r = (recorder = new MediaRecorder(stream));
			r.ondataavailable = (e) => void (e.data.size && parts.push(e.data));
			r.onstop = () => {
				for (const t of stream.getTracks()) t.stop();
				clearInterval(timer);
				recording = false;
				const type = r.mimeType || 'audio/webm';
				onfile(new File(parts, `mic_recording_${Date.now()}.${type.includes('mp4') ? 'm4a' : 'webm'}`, { type }), seconds);
			};
			r.start(250);
			seconds = 0;
			recording = true;
			timer = setInterval(() => seconds++, 1000);
		} catch (e) {
			onerror(`mic error: ${(e as Error).message}`);
		}
	}
	onDestroy(() => recording && recorder?.stop());
</script>

<button type="button" class="b-btn" class:rec={recording} onclick={() => (recording ? recorder?.stop() : start())}>{recording ? `Stop (${seconds} s)` : 'Record sound'}</button>
