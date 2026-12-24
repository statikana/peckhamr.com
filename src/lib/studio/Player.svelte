<script lang="ts">
	/** The recording or video being edited, with buttons to trim at where it's playing. */
	import { newCanvas, toBlob } from './encodeImage';
	import { stem } from './convertHere';
	import { decodeAudio } from './renderAudio';
	import { clock, type Studio } from './studio.svelte';

	let { s }: { s: Studio } = $props();
	let video = $state<HTMLVideoElement>();
	let wave = $state<HTMLCanvasElement>();

	$effect(() => {
		const { file } = s;
		const canvas = wave;
		if (!file || !canvas) return;
		let current = true;
		void decodeAudio(file).then((sound) => {
			if (!current) return;
			s.media.duration = sound.duration;
			draw(canvas, sound.getChannelData(0));
		}, () => {});
		return () => (current = false);
	});
	function draw(canvas: HTMLCanvasElement, samples: Float32Array) {
		const w = (canvas.width = canvas.clientWidth || 500);
		const mid = (canvas.height = 72) / 2;
		const ctx = canvas.getContext('2d')!;
		ctx.strokeStyle = getComputedStyle(canvas).color;
		ctx.lineWidth = 1.2;
		ctx.beginPath();
		const step = Math.max(1, Math.floor(samples.length / w));
		for (let x = 0; x < w; x++) {
			let [min, max] = [1, -1];
			for (const v of samples.subarray(x * step, (x + 1) * step)) {
				if (v < min) min = v;
				if (v > max) max = v;
			}
			ctx.moveTo(x, mid + min * mid * 0.9);
			ctx.lineTo(x, mid + max * mid * 0.9);
		}
		ctx.stroke();
	}

	async function grabFrame() {
		if (!video || !s.file) return;
		const { canvas, ctx } = newCanvas(video.videoWidth || 1280, video.videoHeight || 720);
		ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
		const blob = await toBlob(canvas, 'image/png');
		if (!blob) return;
		s.addFrame({
			id: crypto.randomUUID(),
			from: s.file.name,
			name: `${stem(s.file.name)}_frame_${s.media.time.toFixed(1)}s.png`,
			kind: 'photo',
			bytesBefore: s.file.size,
			bytes: blob.size,
			size: `${canvas.width}x${canvas.height}`,
			url: URL.createObjectURL(blob),
			by: 'browser-frame-grab'
		});
	}
</script>

{#if s.tab === 'video'}
	<!-- svelte-ignore a11y_media_has_caption -->
	<video
		bind:this={video}
		src={s.preview}
		controls
		class="stage-media"
		style:transform="rotate({s.video.rotateDeg}deg) scale({s.video.flipH ? -1 : 1}, {s.video.flipV ? -1 : 1})"
		style:filter={s.video.grayscale ? 'grayscale(1)' : 'none'}
		onloadedmetadata={(e) => Object.assign(s.media, { w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight, duration: e.currentTarget.duration })}
		ontimeupdate={(e) => (s.media.time = e.currentTarget.currentTime)}
	></video>
{:else}
	<canvas bind:this={wave}></canvas>
	<audio src={s.preview} controls ontimeupdate={(e) => (s.media.time = e.currentTarget.currentTime)}></audio>
{/if}
<div class="stage-bar">
	<span class="muted">t={clock(s.media.time)}</span>
	<button type="button" class="btn-xs" onclick={() => s.trimHere('trimStart')}>[ set start</button>
	<button type="button" class="btn-xs" onclick={() => s.trimHere('trimEnd')}>set end ]</button>
	{#if s.tab === 'video'}<button type="button" class="btn-xs" onclick={grabFrame}>frame -> png</button>{/if}
</div>

<style>
	canvas { width: 100%; height: 72px; border: 1px solid var(--mp-border); border-radius: 6px; color: var(--mp-green); }
	audio { width: 100%; height: 34px; }
</style>
