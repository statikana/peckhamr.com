<script lang="ts">
	import { kindOf } from './fileTypes';
	import { isDir, type RigEntry } from './paths';

	let { entry }: { entry: RigEntry } = $props();
	const kind = $derived(entry.locked ? 'locked' : isDir(entry) ? 'dir' : kindOf(entry.name));
</script>

<svg class="fi {kind}" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
	{#if kind === 'dir'}
		<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="currentColor" fill-opacity="0.22" />
	{:else if kind === 'locked'}
		<rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
	{:else if kind === 'image'}
		<rect x="4" y="4" width="16" height="16" rx="2" /><circle cx="9" cy="9.5" r="1.5" /><path d="m5 18 5-5 3 3 2-2 4 4" />
	{:else if kind === 'video'}
		<rect x="3" y="5" width="18" height="14" rx="2" /><path d="m10 9 5 3-5 3z" fill="currentColor" />
	{:else if kind === 'audio'}
		<path d="M9 18V6l10-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" />
	{:else if kind === 'archive'}
		<path d="M4 8h16v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /><path d="M3 4h18v4H3z" /><path d="M10 12h4" />
	{:else if kind === 'program'}
		<rect x="3" y="4" width="18" height="16" rx="2" /><path d="m7 9 3 3-3 3" /><path d="M13 15h4" />
	{:else}
		<path d="M6 3h8l5 5v13H6z" /><path d="M14 3v5h5" />
		{#if kind === 'text' || kind === 'markdown' || kind === 'pdf'}<path d="M9 13h7" /><path d="M9 17h5" />{/if}
	{/if}
	{#if entry.type === 'link'}<path d="M3 21l5-5m0 0H4.5M8 16v3.5" stroke-width="2.2" />{/if}
</svg>

<style>
	.fi { flex: none; color: var(--mp-text-muted); }
	.dir { color: var(--mp-accent-secondary); }
	.image, .video, .audio { color: var(--mp-accent); }
	.pdf, .markdown, .text { color: var(--mp-cyan); }
	.archive { color: var(--mp-yellow); }
	.program { color: var(--mp-green); }
	.locked { color: var(--mp-text-faint); }
</style>
