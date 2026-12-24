<script lang="ts">
	import { onMount } from 'svelte';
	import ToolIcon from './ToolIcon.svelte';

	/** Opens the tool launcher (src/lib/ToolLauncher.svelte). Shows its shortcut only where there's a keyboard. */
	let { class: className = '' }: { class?: string } = $props();
	let mac = $state(false);
	onMount(() => {
		mac = /Mac|iPhone|iPad/.test(navigator.platform);
	});
</script>

<button
	type="button"
	class="tools-btn {className}"
	onclick={() => window.dispatchEvent(new CustomEvent('peckhamr:open-launcher'))}
	title="Tools and search ({mac ? '⌘K' : 'Ctrl+K'})"
	aria-label="Tools and search"
	aria-haspopup="dialog"
>
	<ToolIcon name="apps" size={18} />
	<span class="keys" aria-hidden="true">{mac ? '⌘K' : 'Ctrl K'}</span>
</button>

<style>
	.tools-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
	}
	@media (pointer: coarse), (max-width: 640px) {
		.keys {
			display: none;
		}
	}
</style>
