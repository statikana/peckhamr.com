<script lang="ts">
	import type { Snippet } from 'svelte';
	import InfoTip from './InfoTip.svelte';
	interface Props {
		label: string;
		help: string;
		/** What the "?" is about, if not the label. */
		about?: string;
		/** Takes the whole width of the panel. */
		wide?: boolean;
		/** A group of buttons rather than one control, so clicking the words does nothing. */
		group?: boolean;
		children: Snippet;
	}
	let { label, help, about = label, wide = false, group = false, children }: Props = $props();
</script>

<svelte:element this={group ? 'div' : 'label'} class="field" class:wide>
	<span class="s-label">{label}<InfoTip text={help} label={about} /></span>
	{@render children()}
</svelte:element>
