<script lang="ts">
	/** Which moment. The picture on the stage is the one. */
	import type { Part } from '../../ui/parts.ts';
	import type { MediaWork } from '../work.svelte.ts';
	import TimeField from './TimeField.svelte';

	let { part }: { part: Part<MediaWork> } = $props();
	$effect(() => part.work.player.seek(part.step.values.at as number));
</script>

<TimeField label="At" value={part.step.values.at as number} set={(at) => part.set({ at })} here={() => part.work.player.time} />
