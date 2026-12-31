<script lang="ts">
	/**
	 * The photos that are read into the document (handwriting.svelte.ts), one of them large enough to
	 * compare with what came of it. `small`: only a line about it, for a phone's editor.
	 */
	import ToolIcon from '../bloom/ToolIcon.svelte';
	import PhotoZoom from './PhotoZoom.svelte';
	import type { Handwriting, Photo } from './handwriting.svelte';
	import { lineOf } from './place';

	let { hand, source, small = false, oncompare, ongo }: { hand: Handwriting; source: string; small?: boolean; oncompare: (p: Photo) => void; ongo: (line: number) => void } = $props();

	const p = $derived(hand.shown!);
	const busy = $derived(p.state === 'reading' || p.state === 'waiting');
	const first = $derived(lineOf(source, p.span.from + (p.span.text?.search(/\S/) ?? 0)));
	const last = $derived(lineOf(source.slice(0, p.span.to).trimEnd(), p.span.to));
	/** Not any more once its line was changed, or its package is there. */
	const troubles = $derived(p.troubles.filter((t) => t.to > t.from && source.startsWith(t.text!, t.from) && !(t.needs && new RegExp(`\\\\usepackage[^\\n]*[{, ]${t.needs}[}, ]`).test(source))));
	const preamble = $derived(source.includes('\\begin{document}'));

	let now = $state(0);
	$effect(() => {
		if (p.state !== 'reading') return;
		now = Date.now();
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});
	const seconds = $derived(Math.max(0, Math.round((now - p.since) / 1000)));

	const about = (q: Photo, i: number) => `Photo ${i + 1}: ${q.state === 'read' ? (q.isIn ? 'in the text' : 'taken out') : q.state === 'failed' ? 'not read' : q.state}`;
	const pick = (q: Photo) => {
		hand.shown = q;
		if (small) oncompare(q);
	};
</script>

<section class="panel" class:small aria-label="Photo">
	<div class="head">
		{#if small || hand.photos.length > 1}
			<div class="all">
				{#each hand.photos as q, i (q)}
					<button type="button" class="one" class:on={q === p} aria-pressed={q === p} aria-label={about(q, i)} title={about(q, i)} onclick={() => pick(q)}>
						{#if q.url}<img src={q.url} alt="" />{/if}
						{#if q.state === 'failed' || q.state === 'stopped'}<b class="bad">!</b>{:else if q.state === 'read' && q.isIn}<b>✓</b>{:else if q.state === 'reading'}<b>…</b>{/if}
					</button>
				{/each}
			</div>
		{/if}
		<p class="says" class:bad={p.state === 'failed'}>
			<span aria-live="polite">
				{#if p.state === 'waiting'}Waits for the one before it.
				{:else if p.state === 'reading'}{p.twice ? 'Something in it didn’t add up. Reading it once more…' : 'Reading…'}
				{:else if p.state === 'stopped'}Stopped.
				{:else if p.state === 'failed'}{p.error}
				{:else if !p.isIn}Taken out again.
				{:else}<button type="button" class="link" onclick={() => ongo(first)} title="Go there">{last > first ? `Lines ${first} to ${last}` : `Line ${first}`}</button>{/if}
			</span>
			{#if p.state === 'reading'}<span class="count" aria-hidden="true">{seconds} s</span>{/if}
		</p>
		<div class="do">
			{#if busy}
				<button type="button" class="btn" onclick={() => hand.stop(p)}>Stop</button>
			{:else}
				{#if small && p.url}<button type="button" class="btn" onclick={() => oncompare(p)}>Compare</button>{/if}
				{#if !small || !p.isIn}<button type="button" class="btn" onclick={() => hand.again(p)}>Try again</button>{/if}
				{#if p.isIn && !small}<button type="button" class="btn" onclick={() => hand.takeOut(p)}>Take it out</button>{/if}
			{/if}
			<button type="button" class="btn x" onclick={() => hand.close(p)} aria-label="Close the photo" title="Close the photo"><ToolIcon name="close" size={16} /></button>
		</div>
	</div>
	{#if troubles.length}
		<ul class="troubles">
			{#each troubles as t (t)}
				<li>
					<button type="button" class="link" onclick={() => ongo(lineOf(source, t.from))}>Line {lineOf(source, t.from)}</button>
					<span>{t.says}</span>
					{#if t.needs && preamble}<button type="button" class="link" onclick={() => hand.load(t.needs!)}>Add it</button>{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#if !small && p.url}
		{#key p}<PhotoZoom src={p.url} alt="The page that was photographed" onturn={() => hand.turn(p)} />{/key}
	{/if}
</section>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		background: var(--card);
		border-radius: 18px;
		overflow: hidden;
		font: 400 0.82rem var(--ui-font);
		color: var(--mp-text);
	}
	.head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.4rem 0.6rem;
		padding: 0.4rem 0.4rem 0.4rem 0.8rem;
		border-bottom: 1px solid var(--mp-border);
	}
	.small .head {
		padding-left: 0.4rem;
		border-bottom: none;
	}
	.all {
		display: flex;
		gap: 0.3rem;
		max-width: 100%;
		overflow-x: auto;
	}
	.one {
		position: relative;
		flex: none;
		width: 44px;
		height: 44px;
		padding: 0;
		border: 2px solid transparent;
		border-radius: var(--r-sm);
		background: var(--mp-bg-subtle);
		overflow: hidden;
		cursor: pointer;
	}
	.one.on {
		border-color: var(--mp-accent);
	}
	.one img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.one b {
		position: absolute;
		right: 0;
		bottom: 0;
		min-width: 1rem;
		border-top-left-radius: 6px;
		background: var(--mp-bg-elevated);
		color: var(--mp-green);
		font: 700 0.7rem/1rem var(--ui-font);
		text-align: center;
	}
	.one b.bad {
		color: var(--mp-red);
	}
	.says {
		flex: 1 1 8rem;
		margin: 0;
		line-height: 1.35;
	}
	.says.bad {
		color: var(--mp-red);
	}
	.count {
		color: var(--mp-text-muted);
		font-variant-numeric: tabular-nums;
	}
	.do {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		margin-left: auto;
	}
	.btn {
		padding: 0.35rem 0.65rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg-elevated);
		color: var(--mp-text);
		font: 500 0.8rem var(--ui-font);
		cursor: pointer;
		white-space: nowrap;
	}
	.btn:hover {
		border-color: var(--mp-accent);
	}
	.btn.x {
		display: grid;
		place-items: center;
		padding: 0.35rem;
		border-color: transparent;
		background: transparent;
		color: var(--mp-text-muted);
	}
	.link {
		border: none;
		background: none;
		padding: 0;
		color: var(--mp-cyan);
		font: inherit;
		cursor: pointer;
	}
	.link:hover {
		text-decoration: underline;
	}
	.troubles {
		max-height: 8rem;
		margin: 0;
		padding: 0.5rem 0.8rem;
		border-bottom: 1px solid var(--mp-border);
		list-style: none;
		overflow: auto;
	}
	.troubles li {
		display: flex;
		gap: 0.6rem;
		padding: 0.15rem 0;
		line-height: 1.35;
	}
	.troubles span {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.troubles .link {
		flex: none;
		align-self: start;
	}
	@media (pointer: coarse) {
		.btn,
		.link {
			min-height: 44px;
			min-width: 44px;
		}
		.troubles li {
			align-items: center;
			padding: 0;
		}
		.troubles .link {
			align-self: center;
		}
	}
</style>
