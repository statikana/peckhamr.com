<script lang="ts">
	/** Both ends, and for a video whether it has to begin exactly there. */
	import type { Part } from '../../ui/parts.ts';
	import type { MediaWork } from '../work.svelte.ts';
	import TimeField from './TimeField.svelte';

	let { part }: { part: Part<MediaWork> } = $props();
	const { work } = $derived(part);
	const v = $derived(part.step.values as { from: number; to: number; exact: boolean });
	const now = () => work.player.time;
	const { planned } = $derived(work);
</script>

<TimeField label="From" value={v.from} set={(from) => (part.set({ from }), work.player.seek(from))} here={now} />
<TimeField label="To" value={v.to || work.player.duration} set={(to) => (part.set({ to }), work.player.seek(to))} here={now} />
{#if v.exact || (planned?.video === 'copy' && planned.early > 0.05)}
	<label class="exact"><span>Begin exactly there</span><input type="checkbox" checked={v.exact} onchange={(e) => part.set({ exact: e.currentTarget.checked })} /></label>
	<p class="s-note">{v.exact ? 'For that the video is written anew. That takes a while and loses a little.' : `The video is copied as it is, which is quick. But it can only begin at a whole picture, ${planned!.early.toFixed(1)} s before that.`}</p>
{/if}

<style>
	.exact { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 44px; cursor: pointer; }
	.exact input { width: 22px; height: 22px; margin: 0 0.6rem; accent-color: var(--mp-green); }
</style>
