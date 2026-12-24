<script lang="ts">
	/** Every link and API key: what it opens, how long, and closing it. */
	import PushToggle from './PushToggle.svelte';
	import { driveAction } from './drive/api';
	import { isToolKey, keyKind, keyUrl, permSummary, type KeyRow } from './keys';
	import { count, when } from './rig/paths';

	interface Props {
		keys: KeyRow[];
		onedit: (key: KeyRow) => void;
		/** After one is closed. */
		onchanged: () => void;
		toast: (msg: string, kind?: 'ok' | 'err' | 'info') => void;
	}
	let { keys, onedit, onchanged, toast }: Props = $props();

	const over = (k: KeyRow) => k.status !== 'active';
	const FILTERS = [
		{ name: 'All', has: () => true },
		{ name: 'Links', has: (k: KeyRow) => !isToolKey(k) },
		{ name: 'API keys', has: isToolKey },
		{ name: 'Expired or full', has: over }
	];
	let filter = $state(0);
	const shown = $derived(keys.filter(FILTERS[filter].has));
	/** The one whose Close button was pressed: closing can't be undone, so it asks once more. */
	let closing = $state('');

	function what(k: KeyRow): string {
		const target = k.target_ok ? k.target_name || 'My Drive' : `a deleted ${k.target_type}`;
		if (isToolKey(k)) return k.can_add ? `Saves to ${target}` : 'No access to files';
		return `${keyKind(k) === 'IN' ? 'Into' : 'To'} ${target}`;
	}
	function until(k: KeyRow): string {
		if (k.status === 'expired') return `expired ${when(k.expires_at)}`;
		if (k.status === 'full') return 'full';
		return k.expires_at ? `until ${when(k.expires_at)}` : 'no end date';
	}
	const details = (k: KeyRow) =>
		[
			`${what(k)}. ${permSummary(k)}`,
			until(k),
			k.download_count && count(k.download_count, 'download'),
			k.in_progress && `${k.in_progress} uploading`,
			`made ${when(k.created_at)}`
		]
			.filter(Boolean)
			.join(', ');

	const copy = (k: KeyRow) =>
		navigator.clipboard.writeText(keyUrl(k.token)).then(
			() => toast(isToolKey(k) ? 'Copied the key’s page. The end of the address is the key.' : 'Link copied', 'ok'),
			() => toast('Couldn’t copy', 'err')
		);
	async function close(k: KeyRow) {
		closing = '';
		await driveAction({ action: 'revoke_key', token: k.token }).then(
			() => toast('Closed. Files already sent stay here.', 'info'),
			(err) => toast(err.message, 'err')
		);
		onchanged();
	}
</script>

<div class="cv-scroll">
	<PushToggle {toast} />
	{#if keys.length}
		<div class="filters" role="group" aria-label="Show">
			{#each FILTERS as f, i (f.name)}
				<button type="button" class="cv-btn" aria-pressed={filter === i} onclick={() => (filter = i)}>{f.name} {keys.filter(f.has).length}</button>
			{/each}
		</div>
		<ul>
			{#each shown as k (k.token)}
				<li class:dim={over(k)}>
					<div>
						<strong>{k.label || (isToolKey(k) ? 'API key' : k.target_name || 'Link')}</strong>
						<span>{details(k)}</span>
					</div>
					<div class="acts">
						{#if closing === k.token}
							<button type="button" class="cv-btn danger" onclick={() => close(k)}>Close it for good</button>
							<button type="button" class="cv-btn" onclick={() => (closing = '')}>Keep</button>
						{:else}
							{#if k.status !== 'expired'}<button type="button" class="cv-btn" onclick={() => copy(k)}>Copy</button>{/if}
							<a class="cv-btn" href={keyUrl(k.token)} target="_blank" rel="noopener">Open</a>
							<button type="button" class="cv-btn" onclick={() => onedit(k)}>Edit</button>
							<button type="button" class="cv-btn danger" onclick={() => (closing = k.token)}>{k.status === 'expired' ? 'Remove' : 'Close'}</button>
						{/if}
					</div>
				</li>
			{:else}
				<li>None.</li>
			{/each}
		</ul>
	{:else}
		<p class="cv-msg">No links yet. Share a file or folder to let people see it, make an upload link to let them send you files, or an API key to use Studio and TeX from a script.</p>
	{/if}
</div>

<style>
	.filters { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 1rem; }
	.filters [aria-pressed='true'] { background: var(--mp-btn-bg); border-color: var(--mp-btn-bg); color: var(--mp-btn-fg); }
	ul { list-style: none; margin: 0.4rem 0 0; padding: 0; }
	li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.6rem 1rem; padding: 0.75rem 0; border-bottom: 1px solid var(--mp-border-subtle); font-size: 0.8rem; color: var(--mp-text-muted); }
	li > div:first-child { display: grid; gap: 0.15rem; flex: 1 1 16rem; min-width: 0; overflow-wrap: anywhere; }
	strong { font-size: 0.88rem; color: var(--mp-text); }
	.dim { opacity: 0.6; }
	.acts { display: flex; flex-wrap: wrap; gap: 0.5rem; }
</style>
