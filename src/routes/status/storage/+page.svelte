<script lang="ts">
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import StatusTabs from '../../../lib/StatusTabs.svelte';
	import { ago, bytes, inTime, pct } from '../../../lib/status/format';
	import type { StoragePart } from '../../../lib/server/status/storage';
	import '../../../lib/status/status.css';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	/** Partitions by what they're for; the labels are the disks' own. */
	const NAMES: Record<string, string> = { 'rig-nixos': 'NixOS', 'rig-hdd': 'Cosmo', windows: 'Windows', games: 'Windows games', code: 'Old Windows projects', 'RIG-ESP': 'Boot' };
	const nameOf = (p: StoragePart) => NAMES[p.label] || p.label || (p.fs === 'vfat' ? 'Windows boot' : p.fs === 'ntfs' ? 'Windows recovery' : 'Reserved');
	/** Not worth a row: the few hundred megabytes that boot things. */
	const small = (p: StoragePart) => p.size < 2 * 1024 ** 3 && !p.part_of;
	const diskName = (d: { model: string; name: string }) => (d.name.startsWith('nvme') ? 'Main disk' : 'Hard disk');

	const report = $derived(data.authorized ? data.report : null);
	/** The disk and the parts that are in use every day first, then what belongs to Windows. */
	const disks = $derived([...(report?.disks ?? [])].sort((a, b) => Number(b.name.startsWith('nvme')) - Number(a.name.startsWith('nvme'))));
	const partsOf = (d: { parts: StoragePart[] }) => d.parts.filter((p) => p.total && !small(p)).sort((a, b) => Number(b.fs === 'btrfs') - Number(a.fs === 'btrfs'));
	const mounted = $derived((report?.disks ?? []).flatMap((d) => d.parts).filter((p) => p.total));
	const total = $derived(mounted.reduce((s, p) => s + p.total!, 0));
	const free = $derived(mounted.reduce((s, p) => s + p.free!, 0));
	const couldGo = $derived((report?.leftovers ?? []).filter((l) => l.bytes > 0).sort((a, b) => b.bytes - a.bytes));
	const areasOf = (p: StoragePart) => {
		const list = (p.areas ?? []).filter((a) => a.bytes > 0).sort((a, b) => b.bytes - a.bytes);
		const rest = p.used! - list.reduce((s, a) => s + a.bytes, 0);
		return rest > 0.01 * p.used! ? [...list, { label: 'Everything else', bytes: rest, inside: [] }] : list;
	};
</script>

<svelte:head><title>Storage</title></svelte:head>
<SiteBar title="Status" accent="private" />

<main class="status-page">
	{#if !data.authorized}
		<section class="card"><p>This page is for the site owner.</p></section>
	{:else}
		<StatusTabs />
		<header>
			<h1>Storage</h1>
			{#if report}<p class="muted">{bytes(free)} free of {bytes(total)}. Measured {ago(report.at, data.now)}.</p>{/if}
		</header>
		{#if !report}
			<section class="card"><p>Not measured yet. The rig does it a few minutes after it starts, and every six hours (<code>systemctl start rig-storage</code> does it now).</p></section>
		{:else}
			{#each disks as d (d.name)}
				<section class="card">
					<h2>{diskName(d)} <span class="muted">{d.model}, {bytes(d.size)}</span></h2>
					<div class="whole" role="img" aria-label="How the disk is divided">
						{#each d.parts.filter((p) => !small(p)) as p (p.name)}
							<div style:flex-grow={p.size} class:off={!p.total && !p.part_of} title="{nameOf(p)}, {bytes(p.size)}">
								<i style:width="{pct(p.used ?? 0, p.total ?? 1)}%"></i>
								<span>{nameOf(p)}</span>
							</div>
						{/each}
					</div>
					{#each partsOf(d) as p (p.name)}
						{@const trend = data.trends[p.mount ?? '']}
						<article>
							<h3>{nameOf(p)} <span class:tight={p.free! < 0.1 * p.total!}>{bytes(p.free!)} free</span></h3>
							<p class="muted">
								{bytes(p.used!)} of {bytes(p.total!)} used, {p.fs === 'btrfs' ? 'btrfs, compressed' : 'NTFS'}, at <code>{p.mount}</code>.
								{#if trend}{trend.perDay > 1024 ** 2 ? `Growing ${bytes(trend.perDay)} a day; full ${trend.daysLeft === null ? 'in ages' : inTime(trend.daysLeft)}.` : 'Not growing.'}{/if}
							</p>
							<ul class="areas">
								{#each areasOf(p) as a (a.label)}
									<li>
										{#if a.inside.length}
											<details>
												<summary><span>{a.label}</span><b>{bytes(a.bytes)}</b><i style:width="{pct(a.bytes, p.used!)}%"></i></summary>
												<ul>{#each a.inside as c (c.name)}<li><span>{c.name}</span><b>{bytes(c.bytes)}</b></li>{/each}</ul>
											</details>
										{:else}
											<div class="row"><span>{a.label}</span><b>{bytes(a.bytes)}</b><i style:width="{pct(a.bytes, p.used!)}%"></i></div>
										{/if}
									</li>
								{/each}
							</ul>
						</article>
					{/each}
				</section>
			{/each}

			<div class="grid">
				<section class="card">
					<h2>What could go</h2>
					{#if couldGo.length}
						<ul class="list">{#each couldGo as l (l.path)}<li><b>{bytes(l.bytes)}</b><span><code>{l.path}</code><br /><span class="muted">{l.why}</span></span></li>{/each}</ul>
					{:else}<p class="muted">Nothing left over.</p>{/if}
					{#if data.twice.length}
						<h3 class="twice">In Cosmo more than once</h3>
						<ul class="list">{#each data.twice.slice(0, 12) as t (t.paths[0])}<li><b>{bytes(t.bytes)}</b><span>{#each t.paths as p, i (p)}{#if i}<br />{/if}<code>{p}</code>{/each}</span></li>{/each}</ul>
						<p class="muted">Their folder in Cosmo says so too, and there you can drop one or keep them all.</p>
					{/if}
				</section>
				<section class="card">
					<h2>Biggest files</h2>
					<ul class="list">{#each report.biggest as f (f.path)}<li><b>{bytes(f.bytes)}</b><span><code>{f.path.replace('/srv/cosmo/', 'Cosmo/')}</code></span></li>{/each}</ul>
				</section>
				<section class="card">
					<h2>The laptop's copy</h2>
					{#if data.laptop?.at}
						<p>{bytes(data.laptop.bytes)}, copied {ago(data.laptop.at, data.now)}. The laptop has {bytes(data.laptop.free)} left.</p>
						<p class="muted">{data.laptop.over ? `Files over ${bytes(data.laptop.over)} don't fit there: ${bytes(data.laptop.left_out)} is only on the rig.` : 'Everything is in it.'}</p>
					{:else}
						<p class="muted">Not reported yet. It runs daily while the laptop is on.</p>
					{/if}
					{#if data.laptop?.error}<p class="tight">The last try failed: {data.laptop.error}</p>{/if}
				</section>
				<section class="card">
					<h2>Snapshots</h2>
					<p class="muted">What they hold that isn't in the files any more: what they cost.</p>
					<ul class="list">{#each report.snapshots as s (s.label)}<li><b>{bytes(s.bytes)}</b><span>{s.label}<br /><span class="muted">{s.count} of them ({s.kept})</span></span></li>{/each}</ul>
					<p class="muted">The rig can still start {report.generations} older versions of its system.</p>
				</section>
			</div>
		{/if}
	{/if}
</main>

<style>
	h2 { font-size: 0.95rem; letter-spacing: 0; text-transform: none; color: var(--mp-text); }
	h2 .muted { font-weight: 400; font-size: 0.8rem; }
	h3 { display: flex; justify-content: space-between; gap: 0.8rem; margin: 0; font-size: 0.9rem; letter-spacing: 0; text-transform: none; color: var(--mp-text); }
	h3 span { font-weight: 400; white-space: nowrap; }
	.tight { color: var(--mp-red, #d33); }
	.twice { margin: 1.1rem 0 0.5rem; }
	.whole { display: flex; gap: 3px; height: 2.4rem; margin-bottom: 1.2rem; }
	.whole div { position: relative; flex-basis: 0; min-width: 2.4rem; border-radius: 8px; background: var(--mp-bg-subtle); overflow: hidden; }
	.whole i { position: absolute; inset: 0 auto 0 0; background: var(--grad); opacity: 0.35; }
	.whole span { position: absolute; inset: 0; display: grid; place-items: center start; padding: 0 0.5rem; font-size: 0.74rem; color: var(--mp-text); white-space: nowrap; overflow: hidden; }
	.whole .off { opacity: 0.5; }
	article { padding-top: 0.9rem; margin-top: 0.9rem; border-top: 1px solid var(--mp-border); }
	article p { margin: 0.2rem 0 0.6rem; font-size: 0.8rem; }
	ul { list-style: none; margin: 0; padding: 0; }
	.areas { display: grid; gap: 0.25rem; }
	.areas > li { min-width: 0; }
	.row, summary { position: relative; display: flex; justify-content: space-between; gap: 0.8rem; padding: 0.35rem 0.5rem; border-radius: 6px; overflow: hidden; }
	summary { cursor: pointer; }
	summary span::after { content: ' ›'; color: var(--mp-text-faint); }
	.row i, summary i { position: absolute; inset: 0 auto 0 0; background: var(--grad); opacity: 0.16; }
	.row span, summary span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	b { font-weight: 600; white-space: nowrap; color: var(--mp-text); }
	details ul { padding: 0.2rem 0 0.5rem 1.2rem; }
	details li { display: flex; justify-content: space-between; gap: 0.8rem; padding: 0.15rem 0.5rem 0.15rem 0; font-size: 0.8rem; }
	details li span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.list { display: grid; gap: 0.5rem; }
	.list li { display: grid; grid-template-columns: 4.6rem 1fr; gap: 0.6rem; }
	code { font-size: 0.76rem; overflow-wrap: anywhere; }
</style>
