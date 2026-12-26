<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import SiteBar from '../../../lib/bloom/SiteBar.svelte';
	import StatusTabs from '../../../lib/StatusTabs.svelte';
	import type { Run } from '../../../lib/server/runner/runs';
	import { ago, takes } from '../../../lib/status/format';
	import '../../../lib/status/status.css';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const on = $derived(data.authorized && data.may ? data : null);

	/** From the page first, then live. */
	let live = $state<Run[] | null>(null);
	const runs = $derived(live ?? on?.runs ?? []);
	const OPEN = ['waiting', 'running', 'aside', 'paused'];
	const going = $derived(runs.filter((r) => OPEN.includes(r.state)));
	const over = $derived(runs.filter((r) => !OPEN.includes(r.state)));
	const goingOf = (name: string) => going.find((r) => r.run === name);

	let picked = $state('');
	const shown = $derived(picked || going[0]?.id || runs[0]?.id || '');
	const shownRun = $derived(runs.find((r) => r.id === shown));
	let output = $state('');
	let box = $state<HTMLElement>();
	let confirming = $state('');

	let mounted = $state(false);
	onMount(() => void (mounted = true));
	$effect(() => {
		if (!mounted || !untrack(() => on)) return;
		const id = shown;
		untrack(() => (output = ''));
		const from = new EventSource(`/status/runs/live/?id=${id}`);
		from.addEventListener('state', (e) => {
			live = JSON.parse(e.data);
			void invalidateAll(); // the scripts, and what repeats
		});
		from.addEventListener('text', async (e) => {
			const { text, fresh } = JSON.parse(e.data) as { text: string; fresh: boolean };
			const atEnd = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 40;
			output = ((fresh ? '' : output) + text).slice(-300_000);
			await tick();
			if (atEnd && box) box.scrollTop = box.scrollHeight;
		});
		return () => from.close();
	});

	const SAYS: Record<Run['state'], string> = { waiting: 'Waiting', running: 'Running', aside: 'Making way', paused: 'Paused', done: 'Done', failed: 'Failed', stopped: 'Stopped' };
	const now = $derived(on ? on.now : 0);
	const took = (r: Run) => (r.started && r.ended ? takes(r.ended - r.started) : '');
</script>

<svelte:head><title>Runs</title></svelte:head>
<SiteBar title="Status" accent="private" />

<main class="status-page">
	{#if !data.authorized}
		<section class="card"><p>This page is for the site owner.</p></section>
	{:else}
		<StatusTabs />
		<header>
			<h1>Runs</h1>
			<p class="muted">Your own scripts on the rig, and restarting things.</p>
		</header>
		{#if !data.may}
			<section class="card">
				<p>This works over Tailscale only: whoever can start things here can run anything on the rig.</p>
				{#if data.tailnet}<p><a href="{data.tailnet}/status/runs/">Open it over Tailscale</a></p>{/if}
			</section>
		{:else}
			{#if form && 'problem' in form}<section class="card warn" role="alert"><p>{form.problem}</p></section>{/if}

			{#each going as r (r.id)}
				<section class="card">
					<h2>{r.run}</h2>
					<p>{SAYS[r.state]}{r.why ? `. ${r.why}` : ''}{#if r.started}<span class="muted">, started {ago(r.started * 1000, now)}{r.starts > 1 ? `, ${r.starts} times` : ''}</span>{/if}</p>
					<form method="POST" action="?/change" use:enhance class="row">
						<input type="hidden" name="id" value={r.id} /><input type="hidden" name="run" value={r.run} />
						{#if r.state === 'paused'}<button name="do" value="go_on">Go on</button>{:else}<button name="do" value="pause">Pause</button>{/if}
						<button name="do" value="stop">Stop</button>
						{#if shown !== r.id}<button type="button" onclick={() => (picked = r.id)}>Show what it says</button>{/if}
					</form>
				</section>
			{/each}

			{#if shownRun}
				<section class="card">
					<h2>What {shownRun.run} says</h2>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<pre class="output" bind:this={box} tabindex="0" aria-label="Output of {shownRun.run}">{output || 'Nothing yet.'}</pre>
				</section>
			{/if}

			<section class="card">
				<h2>Scripts</h2>
				{#each data.scripts as s (s.name)}
					{@const busy = goingOf(s.name)}
					<article>
						<h3>{s.name}</h3>
						<p class="muted">{s.file}, changed {ago(s.changed_at, now)}. <a href="/cosmo/#folder={s.folder_id}">Its folder</a></p>
						<details><summary>Read it</summary><pre>{s.text}</pre></details>
						{#if s.every}
							<form method="POST" action="?/forget" use:enhance class="row">
								<input type="hidden" name="run" value={s.name} />
								<p>{s.every.changed ? `It would run every ${s.every.every}, but the script changed since you started it. Read it and start it again.` : `Runs every ${s.every.every}, last ${ago(s.every.last * 1000, now)}.`}</p>
								<button>Don't repeat it</button>
							</form>
						{/if}
						{#if !busy}
							<form method="POST" action="?/start" use:enhance={() => (picked = '', ({ update }) => update({ reset: false }))}>
								<input type="hidden" name="run" value={s.name} /><input type="hidden" name="sha256" value={s.sha256} />
								<label><input type="checkbox" name="gpu" checked /> Uses the GPU</label>
								<label><input type="checkbox" name="steps_aside" checked /> Makes way for what I ask for by hand</label>
								<label>Repeat <select name="every"><option value="">once</option><option value="hour">every hour</option><option value="day">every day</option></select></label>
								<button class="main">Start</button>
							</form>
						{/if}
					</article>
				{:else}
					<p>None yet. In Cosmo, make a folder <b>Runs</b>, in it a folder for each script, and put a <code>run.sh</code> or <code>run.py</code> there.</p>
				{/each}
				<details class="help">
					<summary>What a script can do</summary>
					<p>It sees its own folder and nothing else of yours, and has the internet, the GPU, Python with <code>uv</code>, git and ffmpeg. What it writes to its folder is in Cosmo, and what it says is there afterwards as <code>output.txt</code>.</p>
					<p>A game always comes first. The script is then told to stop, has 20 seconds, and is started again later. So let it save how far it got in its folder, and look there when it starts (<code>RUN_ATTEMPT</code> counts the starts).</p>
				</details>
			</section>

			<section class="card">
				<h2>Restart</h2>
				<form method="POST" action="?/command" use:enhance={() => (confirming = '', ({ update }) => update())} class="row">
					{#each data.commands as [name, label] (name)}
						{#if confirming === name}
							<button name="name" value={name} class="main">Yes, restart {label}</button>
							<button type="button" onclick={() => (confirming = '')}>No</button>
						{:else}
							<button type="button" onclick={() => (confirming = name)}>{label}</button>
						{/if}
					{/each}
				</form>
				{#if form && 'asked' in form}<p class="muted" role="status">The rig is on it.</p>{/if}
			</section>

			{#if over.length}
				<section class="card">
					<h2>Before</h2>
					<ul>
						{#each over.slice(0, 20) as r (r.id)}
							<li><button type="button" class="line" class:on={shown === r.id} onclick={() => (picked = r.id)}><span>{r.run}</span><span class="muted">{SAYS[r.state]}{r.why ? `: ${r.why}` : ''}{took(r) ? `, ${took(r)}` : ''}, {ago(r.ended * 1000, now)}</span></button></li>
						{/each}
					</ul>
				</section>
			{/if}
		{/if}
	{/if}
</main>

<style>
	button { min-height: 2.3rem; padding: 0.35rem 0.9rem; border: 1px solid var(--mp-border-strong); border-radius: 999px; background: none; color: var(--mp-text); font: inherit; font-size: 0.82rem; font-weight: 600; cursor: pointer; }
	button:hover { background: var(--mp-bg-subtle); }
	button.main { background: var(--mp-btn-bg); border-color: var(--mp-btn-bg); color: var(--mp-btn-fg); }
	h3 { margin: 0; font-size: 0.95rem; letter-spacing: 0; text-transform: none; color: var(--mp-text); }
	article { padding: 0.9rem 0; border-top: 1px solid var(--mp-border); }
	article:first-of-type { padding-top: 0; border-top: 0; }
	article p { margin: 0.2rem 0 0.5rem; }
	form { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; margin-top: 0.6rem; }
	form.row { gap: 0.5rem; }
	form.row p { flex: 1 1 14rem; margin: 0; }
	label { display: flex; align-items: center; gap: 0.4rem; min-height: 2rem; font-size: 0.85rem; }
	select { min-height: 2rem; padding: 0.2rem 0.5rem; border: 1px solid var(--mp-border-strong); border-radius: 8px; background: var(--mp-bg); color: var(--mp-text); font: inherit; font-size: 1rem; }
	summary { font-size: 0.82rem; cursor: pointer; }
	.help { margin-top: 0.9rem; }
	pre { max-height: 20rem; margin: 0.5rem 0 0; padding: 0.7rem 0.8rem; overflow: auto; border-radius: 8px; background: var(--mp-bg-subtle); font-size: 0.76rem; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; }
	.output { max-height: 55vh; }
	ul { list-style: none; margin: 0; padding: 0; }
	.line { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 0.8rem; width: 100%; border: 0; border-radius: 8px; font-weight: 400; text-align: left; }
	.line.on { background: var(--mp-bg-subtle); }
</style>
