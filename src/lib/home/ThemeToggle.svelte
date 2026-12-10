<script lang="ts">
	import { onMount } from 'svelte';

	let { class: className = '', compact = false }: { class?: string; compact?: boolean } = $props();
	let theme = $state<'light' | 'dark'>('light');

	function apply(next: 'light' | 'dark') {
		theme = next;
		document.documentElement.setAttribute('data-theme', next);
		try {
			localStorage.setItem('peckhamr-theme', next);
		} catch {}
		window.dispatchEvent(new CustomEvent('peckhamr:theme-change', { detail: next }));
	}

	onMount(() => {
		theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
		const onChange = (e: Event) => {
			const next = (e as CustomEvent<string>).detail;
			if (next === 'dark' || next === 'light') theme = next;
		};
		window.addEventListener('peckhamr:theme-change', onChange);
		return () => window.removeEventListener('peckhamr:theme-change', onChange);
	});
</script>

<button
	type="button"
	class="theme-toggle {className}"
	onclick={() => apply(theme === 'light' ? 'dark' : 'light')}
	aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
	title={theme === 'light' ? 'Dark mode' : 'Light mode'}
>
	<span aria-hidden="true">{theme === 'light' ? '☾' : '☀'}</span>
	{#if !compact}<span>{theme === 'light' ? 'Dark' : 'Light'}</span>{/if}
</button>

<style>
	.theme-toggle {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.3rem 0.6rem;
		font: inherit;
		font-size: 0.78rem;
		color: inherit;
		background: transparent;
		border: 1px solid currentColor;
		border-radius: 999px;
		cursor: pointer;
		opacity: 0.85;
		transition: opacity 0.15s ease;
	}
	.theme-toggle:hover {
		opacity: 1;
	}
</style>
