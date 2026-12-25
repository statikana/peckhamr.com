<script lang="ts">
	import type { Week } from '../server/status/weekly';
	import { ago, bytes } from './format';

	/** The last seven days in numbers: what the Sunday notification says, with a little more. */
	let { week: w, now }: { week: Week; now: number } = $props();
	const grew = $derived(w.grew.map((g) => `${g.bytes < 0 ? '−' : '+'}${bytes(Math.abs(g.bytes))} on ${g.name}`).join(', '));
</script>

<section class="card">
	<h2>The last 7 days</h2>
	<dl>
		<dt>Problems</dt><dd>{w.problems.length ? w.problems.join(', ') : 'None'}</dd>
		{#if w.up !== null}<dt>Site up</dt><dd>{(Math.floor(w.up * 1000) / 10).toFixed(1)}% of the time</dd>{/if}
		<dt>Backups</dt><dd>{w.nights.backed_up} of {w.nights.of} {w.nights.of === 1 ? 'night' : 'nights'}{w.laptop?.at ? `, and to the laptop ${ago(w.laptop.at, now)}` : ''}</dd>
		{#if grew}<dt>Disks</dt><dd>{grew}</dd>{/if}
		<dt>Jobs</dt><dd>{w.jobs.done} done{w.jobs.failed ? `, ${w.jobs.failed} failed` : ''}</dd>
		<dt>Through links</dt><dd>{w.links.in} files in, {w.links.out} out</dd>
		<dt>Visitors</dt><dd>{w.visitors}</dd>
		{#if w.power}<dt>Power</dt><dd>{w.power.kwh.toFixed(1)} kWh, ${w.power.dollars.toFixed(2)}</dd>{/if}
		{#if w.net}<dt>Internet</dt><dd>{Math.round(w.net.down)} down, {Math.round(w.net.up)} up (Mbit/s, on average)</dd>{/if}
	</dl>
	<p class="muted small">It comes as a notification every Sunday evening.</p>
</section>
