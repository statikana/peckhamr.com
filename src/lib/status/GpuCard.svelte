<script lang="ts">
	import { enhance } from '$app/forms';
	import type { GpuJob, GpuState } from '../server/runner/gpu';
	import type { StatusReport } from '../server/status/status';
	import { bytes, JOBS, pct, takes } from './format';

	/** The 4090: how busy it is, what's on it, what waits for it, and keeping it free for a while. */
	let { card, ollama, state, reading, now, error = '' }: { card: NonNullable<StatusReport['rig']>['gpu']; ollama: StatusReport['ollama']; state: GpuState; reading: StatusReport['reading']; now: number; error?: string } = $props();

	const nameOf = (j: GpuJob) => `${JOBS[j.op] ?? j.op}: ${j.name}`;
	const clock = (t: number) => new Date(t).toLocaleString('en-US', { ...(t - now > 12 * 3600_000 ? { weekday: 'short' } : {}), hour: 'numeric', minute: '2-digit' });
	/** "Lecture notes ×24, Transcript ×2" */
	const kinds = $derived([...state.waiting.reduce((m, j) => m.set(j.op, (m.get(j.op) ?? 0) + 1), new Map<string, number>())].map(([op, n]) => `${JOBS[op] ?? op} ×${n}`).join(', '));
	/** What takes hours: one bar each. */
	const long = $derived([...state.batches.filter((b) => b.total > 1).map((b) => ({ ...b, what: JOBS[b.op] ?? b.op })), ...(reading ? [{ ...reading, what: 'Reading every page for Ask' }] : [])]);
	const batch = $derived(state.waiting.filter((j) => j.batch).length);
</script>

<section class="card">
	<h2>GPU</h2>
	{#if card}
		<p class="big">{card.name}</p>
		<dl>
			<dt>Busy</dt>
			<dd>{card.util}%<div class="meter"><div style:width="{card.util}%"></div></div></dd>
			<dt>VRAM</dt>
			<dd>
				{(card.mem_used_mb / 1024).toFixed(1)} of {(card.mem_total_mb / 1024).toFixed(1)} GB
				<div class="meter"><div style:width="{pct(card.mem_used_mb, card.mem_total_mb)}%"></div></div>
			</dd>
			<dt>Temp / power</dt><dd>{card.temp_c} °C, {Math.round(card.power_w)} W</dd>
		</dl>
	{:else}
		<p class="muted">No GPU data.</p>
	{/if}

	<h3>On it now</h3>
	{#if state.hold}
		<p>
			{#if state.hold.by === 'game'}
				A game is streaming.
			{:else if state.hold.run}
				<a href="/status/runs/">{state.hold.why}</a>, one of your runs.
			{:else}
				Reserved{state.hold.why ? ` for ${state.hold.why}` : ''}, until {state.hold.until ? clock(state.hold.until) : 'it ends'}.
			{/if}
			<span class="muted">Local AI is off and jobs wait.</span>
		</p>
		{#if state.hold.by === 'reservation' && state.hold.until}<form method="POST" action="?/release" use:enhance><button>Give it back now</button></form>{/if}
	{/if}
	{#if state.running.length || ollama.models.length}
		<ul class="rows">
			{#each state.running as j (j.id)}
				<li><span title={j.what}>{nameOf(j)}</span><span class="muted">{j.pct}%, {takes(j.left_s)} left</span></li>
			{/each}
			{#each ollama.models as m (m.name)}
				<li><span>Local AI: {m.name}</span><span class="muted">{bytes(m.size_vram)}, {Math.round(m.context_length / 1024)}K ctx</span></li>
			{/each}
		</ul>
	{:else if !state.hold}
		<p class="muted">{ollama.ok ? 'Nothing. Local AI loads a model on the first question.' : "Nothing, and Ollama isn't answering."}</p>
	{/if}

	{#if long.length}
		<h3>Long runs</h3>
		{#each long as l (l.what)}
			<p class="long"><span>{l.what}</span><span class="muted">{l.done.toLocaleString('en-US')} of {l.total.toLocaleString('en-US')}, {takes(l.left_s)}</span></p>
			<div class="meter"><div style:width="{pct(l.done, l.total)}%"></div></div>
		{/each}
	{/if}

	{#if state.waiting.length}
		<h3>{state.waiting.length} waiting, done in {takes(state.left_s)}</h3>
		<details>
			<summary>{kinds}</summary>
			<form method="POST" action="?/cancel" use:enhance>
				<ul class="rows">
					{#each state.waiting.slice(0, 30) as j (j.id)}
						<li><span>{nameOf(j)}</span><button name="id" value={j.id} class="quiet">Cancel</button></li>
					{/each}
				</ul>
				{#if batch > 1}<p class="after"><button name="id" value="batch">Cancel all {batch} of the batch</button></p>{/if}
			</form>
		</details>
	{/if}

	{#if state.hold?.by !== 'reservation'}
		<h3>Keep it free</h3>
		<form method="POST" action="?/reserve" use:enhance class="keep">
			<input name="why" placeholder="What for?" maxlength="80" autocomplete="off" aria-label="What for?" />
			{#each [1, 3, 8, 24] as h (h)}<button name="hours" value={h}>{h} h</button>{/each}
		</form>
		<p class="muted small">Local AI stops and jobs wait until then. Games do this by themselves.</p>
	{/if}
	{#if error}<p class="muted" role="alert">{error}</p>{/if}
</section>

<style>
	button { min-height: 2.1rem; padding: 0.3rem 0.75rem; border: 1px solid var(--mp-border-strong); border-radius: 999px; background: none; color: var(--mp-text); font: inherit; font-size: 0.8rem; font-weight: 600; cursor: pointer; }
	button:hover { background: var(--mp-bg-subtle); }
	button.quiet { min-height: 0; padding: 0 0.5rem; border: 0; font-weight: 400; color: var(--mp-text-muted); }
	input { grid-column: 1 / -1; min-width: 0; min-height: 2.1rem; padding: 0.3rem 0.8rem; border: 1px solid var(--mp-border-strong); border-radius: 999px; background: none; color: var(--mp-text); font: inherit; font-size: 1rem; }
	.long { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 0.8rem; margin: 0.6rem 0 0; font-size: 0.82rem; }
	.keep { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.4rem; }
	summary { font-size: 0.82rem; cursor: pointer; }
	details ul { margin-top: 0.6rem; max-height: 14rem; overflow-y: auto; }
	.after { margin: 0.7rem 0 0; }
	form { margin-bottom: 0.7rem; }
</style>
