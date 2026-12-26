<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import SiteBar from '../../lib/bloom/SiteBar.svelte';
	import StatusTabs from '../../lib/StatusTabs.svelte';
	import PushToggle from '../../lib/cosmo/PushToggle.svelte';
	import { ago, bytes, JOBS, pct } from '../../lib/status/format';
	import Line from '../../lib/status/Line.svelte';
	import UptimeStrip from '../../lib/status/UptimeStrip.svelte';
	import GpuCard from '../../lib/status/GpuCard.svelte';
	import '../../lib/status/status.css';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// Refresh every 30 s while the tab is visible (the rig's own numbers update that often).
	onMount(() => {
		const id = setInterval(() => {
			if (document.visibilityState === 'visible') invalidateAll();
		}, 30_000);
		return () => clearInterval(id);
	});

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
	/** What each unit on the rig is, in words. */
	const SERVICES: Record<string, string> = {
		site: 'The site',
		'front-door': 'Front door',
		'peckhamr-public': 'Public pages',
		magic: 'Magic',
		courses: 'Course planner',
		'cloudflared-rig': 'Way in from the internet',
		'rig-files': 'Rig file browser',
		'rig-runner': 'Job runner',
		ollama: 'Local AI',
		'open-webui': 'Chat',
		'chat-tools': 'What the chat can look up',
		searx: 'Web search in chat',
		tailscaled: 'Tailscale',
		syncthing: 'Vault on the laptop',
		'vault-webdav': 'Vault on the phone',
		'vault-service': 'Vault writer'
	};
	const ORDER = Object.keys(SERVICES);
	const watts = (w: number) => `${Math.round(w)} W`;
	const mbps = (v: number) => `${v >= 100 ? Math.round(v) : v.toFixed(1)} Mbit/s`;
	const DAY = 86_400_000;
	let note = $state('');
</script>

<svelte:head><title>Status</title></svelte:head>

<SiteBar title="Status" accent="private" />

<main class="status-page">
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
			<section class="card warn">The rig's status file last changed {ago(rig.updated_at, st.now)}. Is the <code>rig-status</code> timer running?</section>
		{/if}

		{#each st.alerts.filter((a) => a.notified || st.now - a.since > 5 * 60_000) as a (a.key)}
			<section class="card warn"><strong>{a.title}</strong><br />{a.body} <span class="muted">It started {ago(a.since, st.now)}.</span></section>
		{/each}

		{#if st.unusedKeys?.length}
			<section class="card warn">
				<strong>{st.unusedKeys.length === 1 ? 'A key nobody has used for a month' : `${st.unusedKeys.length} keys nobody has used for a month`}</strong><br />
				{st.unusedKeys.map((k) => `${k.kind === 'token' ? 'API token' : 'Link'} “${k.name}” (${k.last_used_at ? `last used ${ago(k.last_used_at, st.now)}` : 'never used'})`).join(', ')}.
				Revoke what isn't needed in <a href="/cosmo?access">Cosmo, Account, Access</a>.
			</section>
		{/if}

		{#if data.links?.links}
			<section class="card warn">
				<strong>{data.links.links} links in {data.links.notes === 1 ? 'a note' : `${data.links.notes} notes`} lead nowhere</strong><br />
				{data.links.clear ? `For ${data.links.clear === data.links.links ? 'all of them' : data.links.clear} it's clear which note they meant.` : 'What they meant is gone.'}
				<a href="/status/links/">Look and fix</a>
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
					</dl>
				{:else}
					<p class="muted">No data. The site reads <code>/run/rig-status/status.json</code>.</p>
				{/if}
			</section>

			<GpuCard card={rig?.gpu} ollama={st.ollama} state={st.gpu} reading={st.reading} now={st.now} error={form?.gpu} />

			<section class="card">
				<h2>Power</h2>
				{#if st.power.now.total !== null}
					<p class="big">{watts(st.power.now.total)} <span class="muted">at the wall, estimated</span></p>
					<Line points={st.power.day} from={st.now - DAY} to={st.now} step={5 * 60_000} label="Power over the last day" show={watts} />
					<dl class="after">
						<dt>Graphics card</dt><dd>{watts(st.power.now.gpu ?? 0)}</dd>
						<dt>Processor</dt><dd>{watts(st.power.now.cpu ?? 0)}</dd>
						{#if st.power.average !== null && st.power.perMonth !== null}<dt>On average</dt><dd>{watts(st.power.average)}, ${st.power.perMonth.toFixed(2)} a month</dd>{/if}
					</dl>
				{:else}
					<p class="muted">No readings.</p>
				{/if}
			</section>

			<section class="card wide">
				<h2>Internet</h2>
				{#if rig?.speed}
					{@const n = rig.speed}
					<div class="measures">
					{#each [['Download', mbps(n.down_mbps), st.network.down, mbps], ['Upload', mbps(n.up_mbps), st.network.up, mbps], ['Reply time', `${Math.round(n.ping_ms)} ms`, st.network.ping, (v: number) => `${Math.round(v)} ms`]] as const as [name, value, points, show] (name)}
						<div>
							<p class="measure"><span>{name}</span><b>{value}</b></p>
							<Line {points} from={st.now - 14 * DAY} to={st.now} step={5 * 3600_000} label={name} {show} />
						</div>
					{/each}
					{#if n.peers.length}
						<div>
							<p class="measure"><span>Over Tailscale</span></p>
							<ul class="rows">{#each n.peers as p (p.name)}<li><span><i class="dot" class:ok={p.online}></i>{p.name}</span><span class="muted">{!p.online ? 'offline' : p.direct ? 'direct' : `through a relay (${p.relay})`}</span></li>{/each}</ul>
						</div>
					{/if}
					</div>
					<p class="muted small">Tested {ago(n.at, st.now)}, every few hours, never while a game streams.</p>
				{:else}
					<p class="muted">Not tested yet.</p>
				{/if}
			</section>

			<section class="card wide">
				<h2>Services, the last 30 days</h2>
				{#if rig?.services}
					<ul class="services">
						{#each st.uptime.filter((u) => u.service !== 'peckhamr').sort((a, b) => ORDER.indexOf(a.service) - ORDER.indexOf(b.service)) as u (u.service)}
							{@const state = rig.services[u.service] ?? 'active'}
							<li title={u.service}>
								<span class="name"><i class="dot" class:ok={state === 'active'} class:bad={state === 'failed'}></i>{SERVICES[u.service] ?? u.service}{state === 'active' ? '' : ` (${state})`}</span>
								<UptimeStrip name={SERVICES[u.service] ?? u.service} days={u.days} share={u.share} now={st.now} />
								<span class="share">{u.share >= 1 ? '100' : (Math.floor(u.share * 1000) / 10).toFixed(1)}%</span>
							</li>
						{/each}
					</ul>
					<p class="muted small">Each bar is a day: full height is up all day, a flat line is no readings. The site's line also counts the time the rig was off or in Windows, the others only how they did while it was on.</p>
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
				<h3>Jobs, last 24 hours</h3>
				{#if st.jobs.length}
					<ul class="rows">
						{#each st.jobs as j (j.op + j.status)}
							<li><span>{JOBS[j.op] ?? j.op}</span><span class="muted">{j.n} {j.status === 'converted' ? 'done' : j.status}</span></li>
						{/each}
					</ul>
				{:else}
					<p class="muted">None.</p>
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
				<h2>What the site does by itself</h2>
				<ul class="rows">
					{#each st.tasks as t (t.name)}
						<li><span>{t.name}</span><span class="muted" class:fail={!!t.failing}>{t.failing ? `failing for ${duration((st.now - t.failing) / 1000)}: ${t.error}` : t.ran ? ago(t.ran, st.now) : 'running for the first time'}</span></li>
					{:else}
						<li><span class="muted">Nothing here (only the built site runs these).</span></li>
					{/each}
				</ul>
			</section>

			<section class="card">
				<h2>Storage</h2>
				<p><a href="/status/storage/">What fills the disks</a></p>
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
	.fail { color: var(--mp-red, #d33); }
	.after { margin-top: 0.9rem; }
	.measures { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1.1rem 2rem; margin-bottom: 0.9rem; }
	.measures > div { min-width: 0; }
	.measure { display: flex; justify-content: space-between; margin: 0 0 0.5rem; font-size: 0.82rem; }
	.measure b { color: var(--mp-text); font-weight: 600; }
	.services { list-style: none; margin: 0 0 0.8rem; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 27rem), 1fr)); gap: 0.6rem 2.5rem; font-size: 0.82rem; }
	.services li { display: grid; grid-template-columns: 11.5rem 1fr 3.2rem; align-items: center; gap: 0.8rem; min-width: 0; }
	.services .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.share { text-align: right; font-variant-numeric: tabular-nums; color: var(--mp-text-muted); }
	@media (max-width: 640px) {
		.services li { grid-template-columns: 1fr auto; gap: 0.3rem 0.8rem; }
		.services li > :global(.strip) { grid-column: 1 / -1; grid-row: 2; }
	}
</style>
