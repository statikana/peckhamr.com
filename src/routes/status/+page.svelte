<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import StatusTabs from '../../lib/StatusTabs.svelte';
	import PushToggle from '../../lib/cosmo/PushToggle.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	// Refresh every 30 s while the tab is visible (the rig's own numbers update that often).
	onMount(() => {
		const id = setInterval(() => {
			if (document.visibilityState === 'visible') invalidateAll();
		}, 30_000);
		return () => clearInterval(id);
	});

	function bytes(n: number): string {
		if (!n) return '0 B';
		const units = ['B', 'KB', 'MB', 'GB', 'TB'];
		const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
		return `${(n / 1024 ** i).toFixed(i >= 3 ? 1 : 0)} ${units[i]}`;
	}
	function ago(ts: number, now: number): string {
		if (!ts) return 'never';
		const sec = Math.max(0, Math.round((now - ts) / 1000));
		if (sec < 60) return `${sec}s ago`;
		if (sec < 3600) return `${Math.round(sec / 60)}m ago`;
		if (sec < 86400) return `${Math.round(sec / 3600)}h ago`;
		return `${Math.round(sec / 86400)}d ago`;
	}
	function duration(sec: number): string {
		const d = Math.floor(sec / 86400);
		const h = Math.floor((sec % 86400) / 3600);
		const m = Math.floor((sec % 3600) / 60);
		return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
	}
	const UPDATE = {
		waiting: 'is waiting for its tests',
		ci_failed: 'failed its tests, so it stays off the site',
		building: 'is being built',
		held: 'is waiting for your OK',
		failed: "didn't work, so the version before is running",
		rolled_back: 'was taken back by hand'
	} as const;
	let note = $state('');
	const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
</script>

<svelte:head><title>Status</title></svelte:head>

<SiteBar title="Status" accent="private" />

<main class="status">
	{#if !data.authorized}
		<section class="card"><p>This page is for the site owner.</p></section>
	{:else}
		{@const st = data.status}
		{@const rig = st.rig}
		<StatusTabs />
		<header>
			<h1>Status</h1>
			<p class="muted">
				Site {st.site.version}, up {duration((st.now - st.site.started_at) / 1000)}.
				{#if rig}Rig data {ago(rig.updated_at, st.now)}.{:else}No rig data.{/if}
				{#if rig?.site_update && rig.site_update.status !== 'live'}Newer version {rig.site_update.sha.slice(0, 7)} {UPDATE[rig.site_update.status]}.{/if}
			</p>
		</header>

		{#if rig?.stale}
			<section class="card warn">The rig's status file hasn't updated for {ago(rig.updated_at, st.now)}. Is the <code>rig-status</code> timer running?</section>
		{/if}

		{#each st.alerts.filter((a) => a.notified || st.now - a.since > 5 * 60_000) as a (a.key)}
			<section class="card warn"><strong>{a.title}</strong><br />{a.body} <span class="muted">Since {ago(a.since, st.now)}.</span></section>
		{/each}

		{#if st.unusedKeys?.length}
			<section class="card warn">
				<strong>{st.unusedKeys.length === 1 ? 'A key nobody has used for a month' : `${st.unusedKeys.length} keys nobody has used for a month`}</strong><br />
				{st.unusedKeys.map((k) => `${k.kind === 'token' ? 'API token' : 'Link'} “${k.name}” (${k.last_used_at ? `last used ${ago(k.last_used_at, st.now)} ago` : 'never used'})`).join(', ')}.
				Revoke what isn't needed in <a href="/cosmo?access">Cosmo, Account, Access</a>.
			</section>
		{/if}

		<div>
			<PushToggle toast={(m) => (note = m)} />
			{#if note}<p class="muted small" role="status">{note}</p>{/if}
		</div>

		<div class="grid">
			<section class="card">
				<h2>Rig</h2>
				{#if rig}
					<dl>
						<dt>Up</dt><dd>{rig.uptime_s ? duration(rig.uptime_s) : '?'}</dd>
						{#if rig.load}<dt>Load</dt><dd>{rig.load.map((l) => l.toFixed(2)).join(' / ')}</dd>{/if}
						{#if rig.mem}
							<dt>Memory</dt>
							<dd>
								{bytes(rig.mem.total - rig.mem.available)} of {bytes(rig.mem.total)}
								<div class="meter"><div style:width="{pct(rig.mem.total - rig.mem.available, rig.mem.total)}%"></div></div>
							</dd>
						{/if}
						{#if rig.temps}
							<dt>Temperature</dt>
							<dd>{[['Processor', rig.temps.cpu], ['main disk', rig.temps.nvme], ["Cosmo's disk", rig.temps.hdd]].filter(([, t]) => t).map(([n, t]) => `${n} ${t} °C`).join(', ')}</dd>
						{/if}
						<dt>Game stream</dt><dd>{rig.streaming ? 'streaming (local AI paused)' : 'idle'}</dd>
					</dl>
				{:else}
					<p class="muted">No data. The site reads <code>/run/rig-status/status.json</code>.</p>
				{/if}
			</section>

			<section class="card">
				<h2>GPU</h2>
				{#if rig?.gpu}
					{@const g = rig.gpu}
					<p class="big">{g.name}</p>
					<dl>
						<dt>Busy</dt>
						<dd>{g.util}%<div class="meter"><div style:width="{g.util}%"></div></div></dd>
						<dt>VRAM</dt>
						<dd>
							{(g.mem_used_mb / 1024).toFixed(1)} of {(g.mem_total_mb / 1024).toFixed(1)} GB
							<div class="meter"><div style:width="{pct(g.mem_used_mb, g.mem_total_mb)}%"></div></div>
						</dd>
						<dt>Temp / power</dt><dd>{g.temp_c} °C, {Math.round(g.power_w)} W</dd>
					</dl>
				{:else}
					<p class="muted">No GPU data.</p>
				{/if}
			</section>

			<section class="card">
				<h2>Models loaded</h2>
				{#if !st.ollama.ok}
					<p class="muted">Ollama isn't answering{rig?.streaming ? ' (paused for a game stream)' : ''}.</p>
				{:else if st.ollama.models.length === 0}
					<p class="muted">None right now. Ollama loads a model on the first request.</p>
				{:else}
					<ul class="rows">
						{#each st.ollama.models as m (m.name)}
							<li><span>{m.name}</span><span class="muted">{bytes(m.size_vram)}, {Math.round(m.context_length / 1024)}K ctx</span></li>
						{/each}
					</ul>
				{/if}
			</section>

			<section class="card">
				<h2>Services</h2>
				{#if rig?.services}
					<ul class="rows">
						{#each Object.entries(rig.services) as [name, state] (name)}
							<li><span><i class="dot" class:ok={state === 'active'} class:bad={state === 'failed'}></i>{name}</span><span class="muted">{state}</span></li>
						{/each}
					</ul>
				{:else}
					<p class="muted">No data.</p>
				{/if}
			</section>

			<section class="card">
				<h2>Workers</h2>
				<ul class="rows">
					<li>
						<span><i class="dot" class:ok={st.runner?.online} class:bad={st.runner && !st.runner.online}></i>Rig runner{st.runner ? ` (${st.runner.name})` : ''}</span>
						<span class="muted">{st.runner ? ago(st.runner.last_seen, st.now) : 'never seen'}</span>
					</li>
				</ul>
				<h3>Studio jobs</h3>
				<p>{st.jobs.queued} queued, {st.jobs.running} running</p>
				{#if st.jobs.last24h.length}
					<ul class="rows">
						{#each st.jobs.last24h as j (j.op + j.status)}
							<li><span>{j.op}</span><span class="muted">{j.n} {j.status}</span></li>
						{/each}
					</ul>
					<p class="muted small">Last 24 hours.</p>
				{/if}
			</section>

			<section class="card">
				<h2>Nightly maintenance</h2>
				{#if st.maintenance}
					<p>
						<i class="dot" class:ok={st.maintenance.ok} class:bad={!st.maintenance.ok}></i>
						{st.maintenance.ok ? 'All steps passed' : 'Some steps failed'}, {ago(st.maintenance.at, st.now)}
					</p>
					<ul class="rows">
						{#each st.maintenance.steps as s (s.step)}
							<li><span>{s.step}</span><span class:fail={!s.ok} class="muted">{s.ok ? 'ok' : s.error || 'failed'}</span></li>
						{/each}
					</ul>
				{:else}
					<p class="muted">Hasn't run yet (09:17 UTC daily).</p>
				{/if}
			</section>

			<section class="card">
				<h2>Storage</h2>
				{#if rig?.disks}
					<dl>
						{#each rig.disks as d (d.mount)}
							<dt>{d.mount}</dt>
							<dd>{bytes(d.used)} of {bytes(d.size)}<div class="meter"><div style:width="{pct(d.used, d.size)}%"></div></div></dd>
						{/each}
					</dl>
				{/if}
				{#if rig?.disk_health}
					<h3>Drive health</h3>
					<ul class="rows">
						{#each rig.disk_health as d (d.name)}
							<li><span><i class="dot" class:ok={d.ok} class:bad={!d.ok}></i>{d.name}</span><span class="muted">{d.ok ? 'good' : d.detail}</span></li>
						{/each}
					</ul>
				{/if}
				<h3>Databases</h3>
				<ul class="rows">
					{#each st.databases as db (db.name)}
						<li><span>{db.name}</span><span class="muted">{bytes(db.bytes)}</span></li>
					{/each}
				</ul>
			</section>
		</div>
	{/if}
</main>

<style>
	.status {
		max-width: 1200px;
		margin: 0 auto;
		padding: 0.5rem var(--gutter) 4rem;
		font-family: var(--ui-font);
		color: var(--mp-text-body);
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	h1 { margin: 0; color: var(--mp-text); font-family: var(--serif); font-weight: 400; font-size: clamp(2.4rem, 5vw, 3.4rem); line-height: 1; letter-spacing: -0.02em; }
	h2 { margin: 0 0 0.85rem; font-size: 0.72rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.14em; color: var(--soft); }
	h3 { margin: 1rem 0 0.5rem; font-size: 0.72rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.1em; color: var(--soft); }
	header p { margin: 0.4rem 0 0; font-size: 0.8rem; }
	p { margin: 0 0 0.5rem; font-size: 0.85rem; }
	.muted { color: var(--mp-text-muted); }
	.small { font-size: 0.72rem; margin-top: 0.4rem; }
	.big { font-size: 1rem; color: var(--mp-text); }
	.card { background: var(--card); border-radius: 24px; padding: 1.25rem 1.35rem; min-width: 0; }
	.card.warn { border: 1px solid var(--mp-accent); font-size: 0.85rem; }
	.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1rem; }
	dl { display: grid; grid-template-columns: auto 1fr; gap: 0.45rem 1rem; margin: 0; font-size: 0.82rem; }
	dt { color: var(--mp-text-muted); }
	dd { margin: 0; min-width: 0; }
	.meter { height: 6px; border-radius: 999px; background: var(--mp-bg-subtle); margin-top: 0.3rem; overflow: hidden; }
	.meter div { height: 100%; background: var(--grad); border-radius: 999px; }
	.rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.35rem; font-size: 0.82rem; }
	.rows li { display: flex; justify-content: space-between; gap: 0.75rem; min-width: 0; }
	.rows li span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.rows li span:last-child { white-space: nowrap; }
	.fail { color: var(--mp-red, #d33); }
	.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 0.5rem; background: var(--mp-text-muted); vertical-align: middle; }
	.dot.ok { background: var(--mp-green); }
	.dot.bad { background: var(--mp-red, #d33); }
	code { font-size: 0.78rem; }
</style>
