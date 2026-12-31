<script lang="ts">
	/** How loud a sound is from start to end, drawn as wide as there's room. */
	let { shape, high = 24 }: { shape: Float32Array; high?: number } = $props();
	let canvas = $state<HTMLCanvasElement>();
	let wide = $state(0);

	$effect(() => {
		const ctx = canvas?.getContext('2d');
		if (!ctx || !wide) return;
		const dense = Math.min(3, devicePixelRatio || 1);
		const [w, h] = [Math.round(wide * dense), Math.round(high * dense)];
		Object.assign(ctx.canvas, { width: w, height: h });
		ctx.fillStyle = getComputedStyle(ctx.canvas).color;
		// Lines two pixels wide with one between them.
		const step = 3 * dense;
		const each = (shape.length * step) / w;
		for (let i = 0; i * step < w; i++) {
			let most = 0;
			const end = Math.min(shape.length, Math.max(Math.floor(i * each) + 1, Math.floor((i + 1) * each)));
			for (let j = Math.floor(i * each); j < end; j++) if (shape[j] > most) most = shape[j];
			// By how loud it sounds: half the number is far from half as loud.
			const tall = Math.max(dense, Math.min(1, most ** 0.7) * h);
			ctx.fillRect(Math.round(i * step), (h - tall) / 2, 2 * dense, tall);
		}
	});
</script>

<span class="wave" style:height="{high}px" bind:clientWidth={wide}><canvas bind:this={canvas}></canvas></span>

<style>
	.wave { display: block; width: 100%; min-width: 0; overflow: hidden; }
	canvas { display: block; width: 100%; height: 100%; color: var(--mp-text-muted); }
</style>
