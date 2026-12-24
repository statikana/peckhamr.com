<script lang="ts">
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import StatusTabs from '../../../lib/StatusTabs.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Row = Record<string, unknown>;
	const n = (v: unknown) => Number(v || 0);
	const s = (v: unknown) => String(v ?? '');

	function fmtTime(ts: unknown, tz: string): string {
		return new Date(n(ts)).toLocaleString('en-US', {
			timeZone: tz,
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit'
		});
	}
	function ago(ts: unknown): string {
		const sec = Math.max(0, Math.round((Date.now() - n(ts)) / 1000));
		if (sec < 60) return `${sec}s ago`;
		if (sec < 3600) return `${Math.round(sec / 60)}m ago`;
		if (sec < 86400) return `${Math.round(sec / 3600)}h ago`;
		return `${Math.round(sec / 86400)}d ago`;
	}
	function place(r: Row): string {
		return [s(r.city), s(r.region), s(r.country)].filter(Boolean).join(', ') || '—';
	}
	function flag(cc: string): string {
		if (!/^[A-Z]{2}$/.test(cc)) return '🌐';
		return String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0)));
	}
	function href(params: Record<string, string | boolean>): string {
		if (!data.authorized) return '?';
		const cur: Record<string, string> = {
			range: data.range,
			bots: data.includeBots ? '1' : '0',
			me: data.includeMe ? '1' : '0'
		};
		for (const [k, v] of Object.entries(params)) cur[k] = typeof v === 'boolean' ? (v ? '1' : '0') : v;
		return `?${new URLSearchParams(cur)}`;
	}
	function refHost(r: string): string {
		if (r === '(direct)' || r === '(internal)') return r;
		try {
			return new URL(r).host;
		} catch {
			return r;
		}
	}

	const maxSeries = $derived(
		data.authorized ? Math.max(1, ...data.dashboard.series.map((r: Row) => n(r.views))) : 1
	);
	let expanded = $state<string | null>(null);
</script>

<svelte:head>
	<title>Visitors</title>
	<meta name="robots" content="noindex, nofollow, noarchive" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<SiteBar title="Status" accent="private" />

<main class="stats">
	<StatusTabs />
	{#if !data.authorized}
		<section class="card denied">
			<h1>Not authorized</h1>
			<p>Signed in as <b>{data.who}</b>. This page needs a Google sign-in with an approved account.</p>
			<a class="btn" href={data.loginUrl} data-sveltekit-reload>Sign in with Google</a>
		</section>
	{:else}
		{@const d = data.dashboard}
		<header>
			<div>
				<h1>Visitors</h1>
				<p class="muted">{data.email} · times in {data.timeZone}</p>
			</div>
			<nav class="controls">
				<div class="seg">
					{#each ['24h', '7d', '30d', '90d', 'all'] as r}
						<a href={href({ range: r })} class:active={data.range === r} data-sveltekit-reload>{r}</a>
					{/each}
				</div>
				<div class="seg">
					<a href={href({ bots: !data.includeBots })} class:active={data.includeBots} data-sveltekit-reload>bots</a>
					<a href={href({ me: !data.includeMe })} class:active={data.includeMe} data-sveltekit-reload>my visits</a>
				</div>
			</nav>
		</header>

		<section class="kpis">
			<div class="card kpi"><span>{n(d.totals.views).toLocaleString()}</span><small>page views</small></div>
			<div class="card kpi"><span>{n(d.totals.visitors).toLocaleString()}</span><small>unique visitors</small></div>
			<div class="card kpi"><span>{n(d.totals.sessions).toLocaleString()}</span><small>sessions</small></div>
			<div class="card kpi"><span>{n(d.totals.ips).toLocaleString()}</span><small>unique IPs</small></div>
			<div class="card kpi live"><span>{n(d.live.visitors)}</span><small>active (5 min)</small></div>
		</section>

		<section class="card">
			<h2>Traffic</h2>
			{#if d.series.length === 0}
				<p class="muted">No visits in this range yet.</p>
			{:else}
				<div class="chart">
					{#each d.series as r}
						<div class="bar" title="{s(r.k)}: {n(r.views)} views, {n(r.visitors)} visitors">
							<div class="views" style="height: {(n(r.views) / maxSeries) * 100}%"></div>
							<div class="uniq" style="height: {(n(r.visitors) / maxSeries) * 100}%"></div>
						</div>
					{/each}
				</div>
				<div class="axis muted">
					<span>{s(d.series[0].k)}</span><span>{s(d.series[d.series.length - 1].k)}</span>
				</div>
				<p class="legend muted"><i class="sw v"></i> views <i class="sw u"></i> unique visitors</p>
			{/if}
		</section>

		<section class="grid">
			{#each [
				{ title: 'Top pages', rows: d.pages, fmt: (k: string) => k },
				{ title: 'Referrers', rows: d.referrers, fmt: refHost },
				{ title: 'Countries', rows: d.countries, fmt: (k: string) => `${flag(k)} ${k}` },
				{ title: 'Browsers', rows: d.browsers, fmt: (k: string) => k },
				{ title: 'OS', rows: d.oses, fmt: (k: string) => k },
				{ title: 'Devices', rows: d.devices, fmt: (k: string) => k }
			] as box}
				{@const max = Math.max(1, ...box.rows.map((r: Row) => n(r.views)))}
				<div class="card">
					<h2>{box.title}</h2>
					{#if box.rows.length === 0}<p class="muted">—</p>{/if}
					<ul class="toplist">
						{#each box.rows as r}
							<li title={s(r.k)}>
								<div class="fill" style="width: {(n(r.views) / max) * 100}%"></div>
								<span class="k">{box.fmt(s(r.k))}</span>
								<span class="v">{n(r.visitors)} / {n(r.views)}</span>
							</li>
						{/each}
					</ul>
				</div>
			{/each}
		</section>
		<p class="muted small">Lists show visitors / views.</p>

		<section class="card">
			<h2>Visitors ({d.visitors.length})</h2>
			<div class="scroll">
				<table>
					<thead>
						<tr><th>Last seen</th><th>Visitor</th><th>Location</th><th>Network</th><th>IP</th><th>Client</th><th>Views</th><th>Sessions</th><th>First seen</th></tr>
					</thead>
					<tbody>
						{#each d.visitors as v}
							<tr>
								<td title={fmtTime(v.last_seen, data.timeZone)}>{ago(v.last_seen)}</td>
								<td class="mono">
									{#if s(v.user_email)}<b>{s(v.user_email)}</b>{:else}{s(v.visitor_id).slice(0, 8) || '—'}{/if}
								</td>
								<td>{flag(s(v.country))} {place(v)}</td>
								<td class="ellip">{s(v.as_org) || '—'}</td>
								<td class="mono">{s(v.ip) || '—'}</td>
								<td>{s(v.browser)} · {s(v.os)} · {s(v.device)}</td>
								<td>{n(v.views)}</td>
								<td>{n(v.sessions)}</td>
								<td>{fmtTime(v.first_seen, data.timeZone)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<section class="card">
			<h2>Recent page views</h2>
			<div class="scroll">
				<table>
					<thead>
						<tr><th>Time</th><th>Page</th><th>From</th><th>Visitor</th><th>Location</th><th>IP</th><th>Client</th></tr>
					</thead>
					<tbody>
						{#each d.recent as r, i}
							{@const id = `${n(r.ts)}-${i}`}
							<tr class:bot={n(r.is_bot) === 1} onclick={() => (expanded = expanded === id ? null : id)}>
								<td title={fmtTime(r.ts, data.timeZone)}>{ago(r.ts)}</td>
								<td class="mono ellip">{s(r.path)}</td>
								<td class="ellip">{s(r.referrer) ? refHost(s(r.referrer)) : '(direct)'}</td>
								<td class="mono">{s(r.user_email) || s(r.visitor_id).slice(0, 8) || '—'}</td>
								<td>{flag(s(r.country))} {place(r)}</td>
								<td class="mono">{s(r.ip) || '—'}</td>
								<td>{s(r.browser)} · {s(r.os)}{n(r.is_bot) ? ' · bot' : ''}</td>
							</tr>
							{#if expanded === id}
								<tr class="detail"><td colspan="7" class="mono">{s(r.user_agent)}<br />{s(r.as_org)} · referrer: {s(r.referrer) || '(none)'}</td></tr>
							{/if}
						{/each}
					</tbody>
				</table>
			</div>
		</section>
	{/if}
</main>

<style>
	.stats {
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
	.muted { color: var(--mp-text-muted); }
	.small { font-size: 0.75rem; margin: -0.5rem 0 0; }
	header { display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 1rem; }
	header p { margin: 0.25rem 0 0; font-size: 0.8rem; }
	.controls { display: flex; gap: 0.5rem; flex-wrap: wrap; }
	.seg { display: flex; gap: 0.15rem; padding: 0.22rem; border-radius: 999px; background: var(--card); }
	.seg a { padding: 0.38rem 0.8rem; border-radius: 999px; font-size: 0.82rem; font-weight: 600; color: var(--body); text-decoration: none; }
	.seg a.active { background: var(--grad); color: #fff; }
	:global([data-theme='dark']) .seg a.active { color: #1a1320; }
	.card { background: var(--card); border-radius: 24px; padding: 1.25rem 1.35rem; min-width: 0; }
	.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 1rem; }
	.kpi span { display: block; font-family: var(--serif); font-size: 2.8rem; font-weight: 400; line-height: 1; color: var(--mp-text); }
	.kpi small { font-size: 0.75rem; color: var(--mp-text-muted); }
	.kpi.live span { color: var(--mp-green); }
	.chart { display: flex; align-items: flex-end; gap: 2px; height: 160px; }
	.bar { flex: 1; height: 100%; position: relative; min-width: 2px; }
	.bar div { position: absolute; bottom: 0; left: 0; right: 0; border-radius: 6px 6px 0 0; }
	.views { background: var(--mp-accent-secondary); opacity: 0.35; }
	.uniq { background: var(--grad); left: 25% !important; right: 25% !important; }
	.axis { display: flex; justify-content: space-between; font-size: 0.7rem; margin-top: 0.3rem; }
	.legend { font-size: 0.75rem; margin: 0.5rem 0 0; }
	.sw { display: inline-block; width: 10px; height: 10px; border-radius: 6px; margin: 0 0.2rem 0 0.6rem; }
	.sw.v { background: var(--mp-accent-secondary); opacity: 0.35; }
	.sw.u { background: var(--mp-accent); }
	.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 1rem; }
	.toplist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
	.toplist li { position: relative; display: flex; justify-content: space-between; gap: 0.75rem; padding: 0.25rem 0.45rem; font-size: 0.8rem; }
	.toplist .fill { position: absolute; inset: 0 auto 0 0; background: var(--mp-bg-subtle); border-radius: var(--r-sm); z-index: 0; }
	.toplist .k, .toplist .v { position: relative; z-index: 1; }
	.toplist .k { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.toplist .v { color: var(--mp-text-muted); white-space: nowrap; }
	.scroll { overflow-x: auto; }
	table { width: 100%; border-collapse: collapse; font-size: 0.75rem; }
	th { text-align: left; color: var(--mp-text-muted); font-weight: 500; padding: 0.4rem; border-bottom: 1px solid var(--mp-border); white-space: nowrap; }
	td { padding: 0.4rem; border-bottom: 1px solid var(--mp-border-subtle); white-space: nowrap; }
	tbody tr:hover { background: var(--mp-bg-hover); cursor: default; }
	tr.bot { opacity: 0.55; }
	tr.detail td { white-space: normal; color: var(--mp-text-muted); word-break: break-all; }
	.ellip { max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
	.mono { font-variant-numeric: tabular-nums; }
	.denied { max-width: 480px; margin: 4rem auto; text-align: center; }
	.btn { display: inline-block; margin-top: 0.5rem; padding: 0.7rem 1.2rem; border-radius: 999px; background: var(--grad); color: #fff; font-weight: 600; text-decoration: none; }
	.btn:hover { filter: brightness(1.06); }
</style>
