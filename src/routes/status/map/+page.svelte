<script lang="ts">
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import StatusTabs from '../../../lib/StatusTabs.svelte';
	import { ago } from '../../../lib/status/format';
	import type { MapPort, MapService } from '../../../lib/server/status/map';
	import '../../../lib/status/status.css';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const map = $derived(data.authorized ? data.map : null);
	const now = $derived(data.authorized ? data.now : 0);

	let looking = $state('');
	const words = $derived(looking.toLowerCase().split(/\s+/).filter(Boolean));
	/** Every word has to be in it somewhere: a name, a port, a user, a file. */
	const fits = (thing: unknown) => {
		const text = JSON.stringify(thing).toLowerCase();
		return words.every((w) => text.includes(w));
	};

	const KINDS: Array<[MapService['kind'], string]> = [
		['always', 'Always running'],
		['timer', 'By the clock'],
		['once', 'When something asks for it, or at the start']
	];
	const REACH: Record<MapPort['reach'], string> = { rig: 'The rig only', tailnet: 'Tailscale', home: 'Home network and Tailscale' };
	const reach = (p: MapPort) => (p.root_only ? (p.address ? 'Tailscale, at its address' : 'Tailscale itself') : p.address ? `The rig, and Tailscale at its address` : REACH[p.reach]);
	const walls = (ports: number[]) => (ports.length ? `The internet, and here ${ports.length === 1 ? 'port' : 'ports'} ${ports.join(', ')}` : 'The internet, nothing here or at home');
	const until = (t: number) => {
		const min = Math.max(0, Math.round((t - now) / 60_000));
		return min < 90 ? `in ${min} min` : min < 2880 ? `in ${Math.round(min / 60)} h` : `in ${Math.round(min / 1440)} days`;
	};
	/** A module here is public on GitHub; "da-check: module.nix" is in a repo of its own. */
	const source = (file: string) => (file.includes(': ') ? null : `https://github.com/statikana/nixos/blob/master/${file}`);

	const ports = $derived((map?.services ?? []).flatMap((s) => s.ports.map((p) => ({ ...p, service: s.name, what: s.what }))).sort((a, b) => a.port - b.port));
	const shown = $derived({
		services: (map?.services ?? []).filter(fits),
		ports: ports.filter(fits),
		users: (map?.users ?? []).filter(fits),
		versions: (map?.versions ?? []).filter(fits)
	});
</script>

<svelte:head><title>Map | Status</title></svelte:head>
<SiteBar title="Status" accent="private" />

{#snippet files(list: string[])}
	{#each list as f, i (f)}{#if i}<br />{/if}{#if source(f)}<a href={source(f)}><code>{f}</code></a>{:else}<code>{f}</code>{/if}{:else}nixpkgs, as it comes{/each}
{/snippet}

<main class="status-page">
	{#if !data.authorized}
		<section class="card"><p>This page is for the site owner.</p></section>
	{:else}
		<StatusTabs />
		<header>
			<h1>Map</h1>
			<p class="muted">What there is on the rig, read from its configuration and the running system{map ? `, ${ago(map.at, now)}` : ''}. In a terminal there: <code>rig-map</code>.</p>
		</header>
		{#if !map}
			<section class="card"><p>Not written down yet. The rig does it two minutes after it starts, and every five minutes (<code>systemctl start rig-map</code> does it now).</p></section>
		{:else}
			<input type="search" bind:value={looking} placeholder="A service, port, user or file" aria-label="Look for" />
			{#each KINDS as [kind, title] (kind)}
				{@const list = shown.services.filter((s) => s.kind === kind)}
				{#if list.length}
					<section class="card">
						<h2>{title}</h2>
						<ul>
							{#each list as s (s.name + s.user)}
								<li>
									<details>
										<summary>
											<i class="dot" class:ok={s.state === 'active'} class:bad={s.state === 'failed'}></i>
											<span class="what">{s.what}</span>
											<span class="muted"><code>{s.name}</code>{#if s.kind === 'timer' && s.next}, {until(s.next)}{:else if s.state === 'failed'}, failed{/if}</span>
										</summary>
										<dl>
											{#if s.since}<dt>Up since</dt><dd>{ago(s.since, now)}</dd>{/if}
											{#if s.kind === 'timer'}<dt>Last ran</dt><dd>{ago(s.last ?? 0, now)}</dd>{/if}
											<dt>Runs as</dt><dd>{s.user}</dd>
											{#each s.ports as p (p.port)}
												<dt>Port {p.port}</dt><dd>{reach(p)}{#if p.address}: <a href={p.address}>{p.address.replace('https://', '')}</a>{/if}</dd>
											{/each}
											{#if s.may_reach}<dt>Connects to</dt><dd>{walls(s.may_reach)}</dd>{/if}
											<dt>Module</dt><dd>{@render files(s.files)}</dd>
											<dt>Its log</dt><dd><code>journalctl -u {s.name} -e</code></dd>
										</dl>
									</details>
								</li>
							{/each}
						</ul>
					</section>
				{/if}
			{/each}

			<div class="grid">
				{#if shown.ports.length}
					<section class="card">
						<h2>Ports</h2>
						<ul>
							{#each shown.ports as p (`${p.port} ${p.service}`)}<li class="pair"><b>{p.port}</b><span>{p.service}<br /><span class="muted">{reach(p)}</span></span></li>{/each}
						</ul>
						{#if !words.length}<p class="muted small">Open on the home network: TCP {map.open_at_home.tcp.join(', ') || 'none'}, UDP {map.open_at_home.udp.join(', ') || 'none'}. What the router lets in from the internet, only the router knows.</p>{/if}
					</section>
				{/if}
				{#if shown.users.length}
					<section class="card">
						<h2>Users</h2>
						<ul>
							{#each shown.users as u (u.name)}
								<li class="user">
									<b>{u.name}</b>{#if u.signs_in}<span class="tag">{u.key ? 'signs in with a key' : 'has a shell'}</span>{/if}
									<span class="muted">{[u.what, u.runs.length ? `runs ${u.runs.join(', ')}` : '', u.groups.filter((g) => g !== u.name).length ? `in ${u.groups.filter((g) => g !== u.name).join(', ')}` : ''].filter(Boolean).join('; ')}</span>
								</li>
							{/each}
						</ul>
					</section>
				{/if}
				{#if shown.versions.length}
					<section class="card">
						<h2>Versions</h2>
						<ul>
							{#each shown.versions as v (v.name)}<li class="version"><span>{v.name}</span><span class="muted">{v.version}{#if v.note}<br />{v.note}{/if}{#if v.since}, {ago(v.since, now)}{/if}</span></li>{/each}
						</ul>
					</section>
				{/if}
			</div>
			{#if words.length && !shown.services.length && !shown.ports.length && !shown.users.length && !shown.versions.length}<section class="card"><p class="muted">Nothing with that in it.</p></section>{/if}
		{/if}
	{/if}
</main>

<style>
	input { width: 100%; max-width: 26rem; padding: 0.65rem 1rem; border: 0; border-radius: 999px; background: var(--card); color: var(--mp-text); font: 1rem var(--ui-font); }
	ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
	li { min-width: 0; }
	summary { display: grid; grid-template-columns: auto 1fr auto; align-items: baseline; column-gap: 0.1rem; cursor: pointer; list-style: none; }
	summary::-webkit-details-marker { display: none; }
	summary .what { min-width: 0; color: var(--mp-text); }
	summary .muted { padding-left: 0.8rem; text-align: right; font-size: 0.8rem; }
	summary:hover .what { text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--mp-border); }
	dl { margin: 0.5rem 0 0.9rem 1rem; }
	dd { overflow-wrap: anywhere; }
	b { font-weight: 600; color: var(--mp-text); }
	.pair { display: grid; grid-template-columns: 3.6rem 1fr; }
	.pair b { font-variant-numeric: tabular-nums; }
	.user .muted { display: block; }
	.tag { margin-left: 0.5rem; padding: 0.05rem 0.5rem; border-radius: 999px; background: var(--mp-bg-subtle); font-size: 0.72rem; }
	.version { display: flex; justify-content: space-between; gap: 0.8rem; }
	.version .muted { text-align: right; min-width: 0; overflow-wrap: anywhere; }
	@media (max-width: 640px) {
		summary { grid-template-columns: auto 1fr; }
		summary .muted { grid-column: 2; padding-left: 0; text-align: left; }
	}
</style>
