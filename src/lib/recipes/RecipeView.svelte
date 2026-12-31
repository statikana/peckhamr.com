<script lang="ts">
	/** A recipe to cook from: in your units, for as many as you want, with things to tick off. It's also what gets printed. */
	import { onMount, type Snippet } from 'svelte';
	import { keepAwake } from '../awake.ts';
	import { evening, rememberEvening, type Evening } from './device.ts';
	import { readIngredient } from './ingredient.ts';
	import { brief, choicesFor, showIngredient, textOf, type Piece, type Units } from './measure.ts';
	import { decimal, fraction } from './numbers.ts';
	import { isWeb, servingsOf, type KeptRecipe, type Recipe } from './recipe.ts';
	import { readSteps, showStep } from './steps.ts';

	let {
		recipe,
		units: first = 'written',
		key = '',
		cooking = true,
		top,
		end
	}: {
		recipe: Recipe & Partial<KeptRecipe>;
		units?: Units;
		/** What the evening's ticks are remembered under. */
		key?: string;
		/** Not next to the editor: there it's only a look at the result. */
		cooking?: boolean;
		/** Under the title. */
		top?: Snippet;
		/** After the steps. */
		end?: Snippet;
	} = $props();

	const id = $props.id();
	// svelte-ignore state_referenced_locally
	let units = $state(first);
	let now = $state<Evening>({ times: 1, picks: {}, done: {} });
	let open = $state('');
	let awake = $state<boolean | null>(null);
	let typing = $state<string | null>(null);

	const groups = $derived.by(() => {
		let i = 0;
		return recipe.ingredients.map((p) => ({ title: p.title, lines: p.lines.map((raw) => ({ i: i++, key: `${p.title}|${raw}`, line: readIngredient(raw), part: p.title })) }));
	});
	const lines = $derived(groups.flatMap((g) => g.lines));
	const view = $derived({ units, times: now.times });
	const shown = $derived(lines.map((l) => showIngredient(l.line, view, now.picks[l.key])));
	const steps = $derived.by(() => {
		const all = recipe.steps.flatMap((p) => p.lines.map((text) => ({ title: p.title, text })));
		const read = readSteps(all, lines.map((l) => l.line), (i) => lines[i].part);
		let i = 0;
		return recipe.steps.map((p) => ({ title: p.title, steps: p.lines.map((text, n) => ({ n: n + 1, key: `step ${p.title}|${n}|${text}`, step: read[i++] })) }));
	});
	const serves = $derived(servingsOf(recipe.servings));
	const count = $derived((serves?.n ?? 1) * now.times);
	const times = $derived([['Prep', recipe.prep], ['Cook', recipe.cook], ['Total', recipe.total]].filter(([, t]) => t));
	/** Smaller print where that gets it on one page. What needs two anyway gets a size that's easy to read. */
	const length = $derived(lines.reduce((n, l) => n + l.line.raw.length + 30, 0) + recipe.steps.flatMap((p) => p.lines).reduce((n, l) => n + l.length + 60, 0));
	const said = (n: number) => fraction(n) || decimal(n);

	onMount(() => {
		// Chosen since the page was loaded.
		units = (/recipe_units=(cups|grams|written)/.exec(document.cookie)?.[1] as Units | undefined) ?? units;
		if (!cooking) return;
		now = evening(key) ?? now;
		return keepAwake((on) => (awake = on));
	});
	const remember = () => cooking && rememberEvening(key, $state.snapshot(now) as Evening);

	function use(to: Units) {
		units = to;
		now.picks = {};
		open = '';
		document.cookie = `recipe_units=${to}; path=/cosmo/recipes; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
		remember();
	}
	function make(times: number) {
		if (!(times > 0)) return;
		now.times = Math.min(Math.max(times, 0.01), 100);
		remember();
	}
	/** A half at a time below two. */
	const step = (by: 1 | -1) => {
		const small = by > 0 ? count < 2 : count <= 2;
		const next = small ? (Math.round(count * 2) + by) / 2 : Math.round(count) + by;
		if (next > 0) make(next / (serves?.n ?? 1));
	};
	function typed() {
		const n = Number(typing?.replace(',', '.').replace('½', '.5'));
		if (typing !== null && n > 0) make(n / (serves?.n ?? 1));
		typing = null;
	}
	function pick(key: string, choice: Evening['picks'][string]) {
		now.picks[key] = choice;
		open = '';
		remember();
	}
	function tick(key: string) {
		if (now.done[key]) delete now.done[key];
		else now.done[key] = true;
		remember();
	}
	const ticked = $derived(Object.keys(now.done).length);
</script>

{#snippet piecesOf(pieces: Piece[], box: string)}{#each pieces as p, i (i)}{#if p.is}<label for={box} class="amount">{p.text}</label>{:else}<label for={box}>{p.text}</label>{/if}{/each}{/snippet}

<article class="recipe" class:cooking style:--print={length < 3200 ? '11pt' : length < 5200 ? '9.5pt' : length < 5600 ? '8.5pt' : '10pt'}>
	<header>
		<h1>{recipe.title}</h1>
		{#if recipe.about}<p class="about">{recipe.about}</p>{/if}
		<p class="facts">
			{#each times as [name, t] (name)}<span>{name} {t}</span>{/each}
			{#if isWeb(recipe.source)}<a class="screen" href={recipe.source} target="_blank" rel="noreferrer noopener">{new URL(recipe.source).hostname.replace(/^www\./, '')}</a>{:else if recipe.source}<span>{recipe.source}</span>{/if}
			<span class="paper">{serves ? `${said(count)} ${serves.what || (count === 1 ? 'serving' : 'servings')}` : now.times === 1 ? '' : `${said(now.times)} times the recipe`}</span>
		</p>
		{@render top?.()}
	</header>

	<div class="set">
		<div class="seg" role="group" aria-label="Units">
			{#each [['written', 'As written'], ['cups', 'Cups'], ['grams', 'Grams']] as const as [u, name] (u)}<button type="button" aria-pressed={units === u} onclick={() => use(u)}>{name}</button>{/each}
		</div>
		<div class="many">
			{#if serves}
				<button type="button" class="round" aria-label="Fewer" onclick={() => step(-1)} disabled={count <= 0.5}>−</button>
				<label class="count"><input inputmode="decimal" aria-label="How many" value={typing ?? said(count)} size="3" onfocus={(e) => ((typing = decimal(count)), requestAnimationFrame(() => e.currentTarget?.select?.()))} oninput={(e) => (typing = e.currentTarget.value)} onblur={typed} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} /> {serves.what || 'servings'}</label>
				<button type="button" class="round" aria-label="More" onclick={() => step(1)}>+</button>
			{/if}
			<div class="seg" role="group" aria-label="Times the recipe">
				{#each [0.5, 1, 2, 3] as t (t)}<button type="button" aria-pressed={now.times === t} onclick={() => make(t)}>{said(t)}×</button>{/each}
			</div>
		</div>
		{#if now.times > 2}<p class="hint">Times and pan sizes don’t grow along: a bigger pan, or two, and look earlier or later.</p>{/if}
	</div>

	<div class="cols">
		<section class="ingredients" aria-label="Ingredients">
			<h2>Ingredients</h2>
			{#each groups as g, gi (gi)}
				{#if g.title}<h3>{g.title}</h3>{/if}
				<ul>
					{#each g.lines as l (l.i)}
						{@const s = shown[l.i]}
						{@const box = `${id}-i${l.i}`}
						{@const choices = open === l.key ? choicesFor(l.line, now.times) : []}
						<li class:done={now.done[l.key]}>
							{#if cooking}<input type="checkbox" id={box} checked={!!now.done[l.key]} onchange={() => tick(l.key)} aria-label={textOf(s)} />{/if}
							<div>
								<p>{#each s.pieces as p, i (i)}{#if p.is === 'main' && choicesFor(l.line, now.times).length}<button type="button" class="main" aria-expanded={open === l.key} title="In other units" onclick={() => (open = open === l.key ? '' : l.key)}>{p.text}</button>{:else}<label for={box} class:amount={p.is}>{p.text}</label>{/if}{/each}{#if s.unread}<span class="times" title="This amount couldn’t be read, so it’s as written">×{said(now.times)}</span>{/if}</p>
								{#if s.note}<small>{s.note}</small>{/if}
								{#if choices.length}
									<div class="choices" role="group" aria-label="Show it in">
										{#each choices as c (c.choice)}<button type="button" aria-pressed={c.text === s.pieces.find((p) => p.is === 'main')?.text} onclick={() => pick(l.key, c.choice)}>{c.text}</button>{/each}
									</div>
								{/if}
							</div>
						</li>
					{/each}
				</ul>
			{:else}<p class="hint">There are no ingredients in it.</p>{/each}
		</section>

		<section class="steps" aria-label="Steps">
			<h2>Steps</h2>
			{#each steps as g, gi (gi)}
				{#if g.title}<h3>{g.title}</h3>{/if}
				<ol>
					{#each g.steps as s, si (si)}
						{@const box = `${id}-s${gi}-${si}`}
						<li class:done={now.done[s.key]}>
							{#if cooking}<input type="checkbox" id={box} checked={!!now.done[s.key]} onchange={() => tick(s.key)} aria-label={`Step ${s.n}`} />{/if}
							<label class="n" for={box}>{s.n}</label>
							<div>
								<p>{@render piecesOf(showStep(s.step, view), box)}</p>
								{#if s.step.uses.length}<small class="uses">{s.step.uses.map((i) => brief(lines[i].line, shown[i])).join(' · ')}</small>{/if}
							</div>
						</li>
					{/each}
				</ol>
			{:else}<p class="hint">There are no steps in it.</p>{/each}
		</section>
	</div>

	{@render end?.()}
	{#if recipe.source}<p class="paper from">{recipe.source}</p>{/if}
	{#if cooking}
		<p class="hint foot">
			{#if awake}The screen stays on while this is open.{:else if awake === false}This browser won’t keep the screen on.{/if}
			{#if ticked}<button type="button" class="link" onclick={() => ((now.done = {}), remember())}>Clear the ticks</button>{/if}
		</p>
	{/if}
</article>

<style>
	.recipe { color: var(--mp-text-body); font: 1rem/1.5 var(--ui-font); }
	h1 { margin: 0; font: 400 2rem/1.15 var(--serif); color: var(--mp-text); overflow-wrap: anywhere; }
	h2 { margin: 0 0 0.6rem; font: 600 0.82rem var(--ui-font); color: var(--mp-text-muted); }
	h3 { margin: 1.2rem 0 0.4rem; font: 600 1rem var(--ui-font); color: var(--mp-text); }
	p { margin: 0; }
	small { display: block; font-size: 0.86rem; color: var(--mp-text-muted); }
	.about { margin-top: 0.4rem; white-space: pre-line; color: var(--mp-text-muted); }
	.facts { display: flex; flex-wrap: wrap; gap: 0.1rem 1rem; margin-top: 0.5rem; font-size: 0.88rem; color: var(--mp-text-muted); }
	.facts a { color: var(--mp-accent-secondary); }
	.paper { display: none; }

	.set { display: grid; gap: 0.7rem; margin: 1.1rem 0 1.4rem; }
	.many { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
	.seg { display: inline-flex; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); overflow: hidden; width: fit-content; }
	.seg button { min-width: 2.9rem; min-height: 2.75rem; padding: 0 0.85rem; border: 0; background: none; color: var(--mp-text); font: 600 0.86rem var(--ui-font); cursor: pointer; }
	.seg button + button { border-left: 1px solid var(--mp-border); }
	.seg button[aria-pressed='true'] { background: var(--mp-btn-bg); color: var(--mp-btn-fg); }
	.round { width: 2.75rem; height: 2.75rem; border: 1px solid var(--mp-border-strong); border-radius: 50%; background: none; color: var(--mp-text); font-size: 1.2rem; cursor: pointer; }
	.round:disabled { opacity: 0.4; }
	.count { display: inline-flex; align-items: center; gap: 0.4rem; font-size: 0.92rem; }
	.count input { width: 3rem; height: 2.75rem; box-sizing: border-box; padding: 0; border: 1px solid transparent; border-radius: var(--r-sm); background: var(--mp-bg-subtle); color: var(--mp-text); font: 600 1.05rem var(--ui-font); text-align: center; }
	.hint { font-size: 0.86rem; color: var(--mp-text-muted); }

	ul, ol { margin: 0; padding: 0; list-style: none; }
	li { display: flex; gap: 0.7rem; padding: 0.55rem 0; border-top: 1px solid var(--mp-border-subtle); font-size: 1.12rem; line-height: 1.45; color: var(--mp-text); }
	li > div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
	li input { flex: none; width: 1.5rem; height: 1.5rem; margin: 0.05rem 0; accent-color: var(--mp-green); cursor: pointer; }
	:global([data-theme='dark']) li input { color-scheme: dark; }
	.cooking li label { cursor: pointer; }
	li.done p, li.done small { color: var(--mp-text-faint); text-decoration: line-through; text-decoration-thickness: 1px; }
	.main { margin: -0.5rem -0.2rem; padding: 0.5rem 0.2rem; border: 0; background: none; color: inherit; font: inherit; font-weight: 600; text-align: left; text-decoration: underline dotted var(--mp-text-faint); text-underline-offset: 4px; cursor: pointer; }
	.amount { font-weight: 600; }
	.steps .amount { font-weight: inherit; }
	.times { margin-left: 0.4rem; padding: 0 0.35rem; border-radius: 6px; background: var(--mp-bg-subtle); font-size: 0.86rem; font-weight: 600; }
	.choices { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.6rem; }
	.choices button { min-height: 2.75rem; padding: 0 0.8rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: none; color: var(--mp-text); font: 0.95rem var(--ui-font); cursor: pointer; }
	.choices button[aria-pressed='true'] { border-color: var(--mp-text); font-weight: 600; }

	.steps { margin-top: 1.8rem; }
	.steps li { padding: 0.8rem 0; line-height: 1.5; }
	/* The number is the box to tick. */
	.steps li input { position: absolute; opacity: 0; pointer-events: none; }
	.n { flex: none; width: 1.9rem; height: 1.9rem; border-radius: 50%; background: var(--mp-bg-subtle); font: 600 0.92rem/1.9rem var(--ui-font); text-align: center; text-decoration: none; }
	.done .n { background: var(--mp-green); color: var(--mp-bg); }
	li input:focus-visible + .n { outline: 2px solid var(--mp-accent-secondary); outline-offset: 2px; }
	.uses { margin-top: 0.3rem; font-size: 0.92rem; }
	.foot { margin-top: 1.4rem; }
	.link { min-height: 2.75rem; padding: 0 0.3rem; border: 0; background: none; color: var(--mp-accent-secondary); font: inherit; cursor: pointer; }

	@media screen and (min-width: 800px) {
		.cooking .set { grid-template-columns: auto 1fr; align-items: center; gap: 0.7rem 1.5rem; }
		.cooking .set .hint { grid-column: 1 / -1; }
		.cooking .cols { display: grid; grid-template-columns: minmax(16rem, 2fr) 3fr; gap: 2.5rem; align-items: start; }
		.cooking .ingredients { position: sticky; top: 1rem; max-height: calc(100dvh - 2rem); overflow-y: auto; }
		.cooking .steps { margin-top: 0; }
	}

	@media print {
		.recipe { --mp-text: #000; --mp-text-body: #000; --mp-text-muted: #333; --mp-text-faint: #000; color: #000; font-size: var(--print); line-height: 1.35; }
		h1 { font-size: 1.9em; break-after: avoid; }
		h2, h3 { font-size: 1.05em; color: #000; break-after: avoid; }
		h2 { margin: 0 0 0.3em; }
		h3 { margin: 0.6em 0 0.2em; }
		.facts { font-size: 0.92em; margin-top: 0.3em; }
		.facts .paper, .from { display: block; }
		.set, .choices, .uses, .foot, .screen, li input { display: none; }
		.ingredients { margin: 0.9em 0; }
		.ingredients ul { columns: 2; column-gap: 2.2em; }
		.ingredients li { padding: 0.12em 0; }
		.steps { margin: 0; }
		.steps li { gap: 0.5em; padding: 0.22em 0; }
		li { border: 0; font-size: 1em; line-height: 1.35; break-inside: avoid; }
		li.done p, li.done small { color: #000; text-decoration: none; }
		.main { margin: 0; padding: 0; text-decoration: none; }
		.times { background: none; }
		.n, .done .n { width: 1.5em; height: auto; background: none; color: #000; font: inherit; font-weight: 600; text-align: left; }
		small { font-size: 0.88em; }
		.from { margin-top: 1em; font-size: 7.5pt; color: #333; overflow-wrap: anywhere; }
	}
</style>
