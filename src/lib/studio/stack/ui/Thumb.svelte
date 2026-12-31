<script lang="ts">
	/** A card's small picture. The last one stays until the next is there. */
	let { picture, old = false }: { picture: ImageBitmap | null | undefined; old?: boolean } = $props();
	let canvas = $state<HTMLCanvasElement>();

	$effect(() => {
		// It can be let go of again in the meantime: then it has no size.
		if (!picture?.width || !canvas) return;
		canvas.width = picture.width;
		canvas.height = picture.height;
		canvas.getContext('2d')!.drawImage(picture, 0, 0);
	});
</script>

<span class="thumb" class:old><canvas bind:this={canvas} width="1" height="1"></canvas></span>

<style>
	.thumb { display: grid; place-items: center; flex: none; width: 52px; height: 52px; overflow: hidden; border-radius: 10px; background: var(--mp-bg-subtle); }
	canvas { max-width: 100%; max-height: 100%; background: repeating-conic-gradient(#dcd7d4 0 25%, #fff 0 50%) 0 0 / 10px 10px; transition: opacity 0.15s; }
	/* Only when it takes a while. */
	.old canvas { opacity: 0.45; transition-delay: 0.25s; }
</style>
