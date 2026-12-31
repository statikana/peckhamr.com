<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { driveAction } from '../drive/api';
	import { fileAt, withNewest } from '../kept';
	import type { Table } from '../table';
	import { day, show, type Range } from './axis';
	import { AGGREGATES, canColor, columnsOf, fits, guess, KINDS, type Choice } from './columns';
	import { canvasPen, colorOf, draw, frameOf, lookOf, mark, PAPER, readAt, spot, svgPen, whole, type Frame, type Look, type Reading } from './draw';
	import { plotOf } from './series';

	/** A table as a plot. It opens on what its columns look like (columns.ts); what's chosen after that is remembered for the file. */
	let { table, name, src, cut = false, full = false }: { table: Table; name: string; src: string; cut?: boolean; full?: boolean } = $props();

	// ---------------------------------------------------------------- what's plotted
	const KEY = 'cosmo-plots';
	type Kept = { at: number; choice: Choice };
	function kept(): Record<string, Kept> {
		try {
			return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
		} catch {
			return {}; // a private window
		}
	}
	// A new table is a new plot: TextView.svelte.
	// svelte-ignore state_referenced_locally
	const [columns, file] = [columnsOf(table), fileAt(src)];
	const first = guess(columns);
	let choice = $state.raw<Choice>(fits(columns, file ? kept()[file.key]?.choice : undefined) ?? first);
	function choose(change: Partial<Choice>) {
		choice = { ...choice, ...change };
		zoom = reading = null;
		hidden.clear();
		if (!file) return;
		try {
			localStorage.setItem(KEY, JSON.stringify(withNewest(kept(), file.key, { at: Date.now(), choice })));
		} catch {
			// a private window
		}
	}
	let ys = $state<HTMLDetailsElement>();
	const numbers = columns.filter((c) => c.kind === 'number');
	const colors = columns.filter(canColor);
	const chosen = $derived(JSON.stringify(choice) !== JSON.stringify(first));

	const plot = $derived(plotOf(columns, choice, (n, date) => (date ? day(n) : show(n))));
	const hidden = new SvelteSet<number>();
	const shown = $derived(plot.series.filter((s) => !hidden.has(s.slot)));
	const logY = $derived(choice.logY && plot.kind !== 'histogram');
	const notes = $derived([...(cut ? [`This is of the first ${table.rows.length.toLocaleString('en-US')} rows: the file goes on.${full ? '' : ' Full screen reads more of it.'}`] : []), ...plot.notes]);
	const wrong = $derived(plot.wrong || (shown.length ? '' : 'Everything is hidden. Tap a name to show it.'));

	// ---------------------------------------------------------------- on the screen
	let box = $state<HTMLElement>();
	let canvas = $state<HTMLCanvasElement>();
	let width = $state(0);
	let look = $state.raw<Look>();
	let zoom = $state.raw<{ x: Range; y: Range | null } | null>(null);
	let tall = $state(0);
	const height = $derived(full ? Math.max(260, Math.min(tall - 330, 720)) : Math.round(Math.min(440, Math.max(270, width * 0.62))));

	let pencil: CanvasRenderingContext2D | null = null;
	const measureIn = (font: string) => (text: string, size: number) => {
		pencil ??= document.createElement('canvas').getContext('2d')!;
		pencil.font = `${size}px ${font}`;
		return pencil.measureText(text).width;
	};
	const frame = $derived.by((): Frame | null => {
		if (!width || !look || wrong) return null;
		const ends = whole(plot, shown, logY, zoom?.x) ?? whole(plot, shown, logY);
		return ends && frameOf(plot, shown, { x: zoom?.x ?? ends.x, y: zoom?.y ?? ends.y }, logY, width, height, measureIn(look.font));
	});
	$effect(() => {
		if (!canvas || !frame || !look) return;
		const [c, f, l, p, s] = [canvas, frame, look, plot, shown];
		const next = requestAnimationFrame(() => {
			const sharp = Math.min(3, devicePixelRatio || 1);
			c.width = width * sharp;
			c.height = height * sharp;
			const ctx = c.getContext('2d')!;
			ctx.scale(sharp, sharp);
			draw(canvasPen(ctx, l.font), p, s, f, l, width, height, measureIn(l.font));
		});
		return () => cancelAnimationFrame(next);
	});
	onMount(() => {
		const again = () => (look = lookOf(box!));
		again();
		// Its letters are measured, so once more when they're there.
		void document.fonts.ready.then(again);
		const theme = new MutationObserver(again);
		theme.observe(document.documentElement, { attributeFilter: ['data-theme'] });
		return () => theme.disconnect();
	});

	// ---------------------------------------------------------------- pointing, zooming
	let reading = $state.raw<Reading | null>(null);
	let drag = $state.raw<{ x: number; y: number; toX: number; toY: number } | null>(null);
	/** Fingers on it, and what's under them. */
	const fingers = new Map<number, number>();
	let pinch: { x: Range; a: number; b: number } | null = null;
	let lastTap = 0;

	const at = (e: PointerEvent) => {
		const r = canvas!.getBoundingClientRect();
		return [e.clientX - r.left, e.clientY - r.top] as const;
	};
	const read = (x: number, y: number) => (reading = frame && readAt(plot, shown, frame, x, y));
	const back = () => (zoom = reading = null);

	function onDown(e: PointerEvent) {
		if (!frame || e.button) return;
		const [x, y] = at(e);
		if (e.pointerType === 'mouse') {
			canvas!.setPointerCapture(e.pointerId);
			drag = { x, y, toX: x, toY: y };
			return;
		}
		fingers.set(e.pointerId, x);
		if (fingers.size === 2) {
			const [a, b] = [...fingers.values()];
			reading = null;
			pinch = Math.abs(a - b) > 20 ? { x: frame.x, a: (a - frame.left) / frame.width, b: (b - frame.left) / frame.width } : null;
		} else if (fingers.size === 1) read(x, y);
	}
	function onMove(e: PointerEvent) {
		if (!frame) return;
		const [x, y] = at(e);
		if (drag) {
			drag = { ...drag, toX: x, toY: y };
			reading = null;
		} else if (e.pointerType === 'mouse') read(x, y);
		else if (fingers.has(e.pointerId)) {
			fingers.set(e.pointerId, x);
			if (pinch && fingers.size === 2) stretch(pinch);
			else if (fingers.size === 1) read(x, y);
		}
	}
	/** What was under the two fingers stays under them. */
	function stretch(from: NonNullable<typeof pinch>) {
		const [a, b] = [...fingers.values()].map((x) => (x - frame!.left) / frame!.width);
		if (Math.abs(a - b) < 0.03) return;
		const k = (from.a - from.b) / (a - b);
		if (k <= 0) return;
		const start = from.a - a * k;
		// The part of the axis that was in sight, in its own scale.
		const value = (p: number) => spot({ ...frame!, x: from.x }, plot, frame!.left + p * frame!.width, 0)[0];
		const ends = whole(plot, shown, logY);
		if (!ends) return;
		const x: Range = [Math.max(ends.x[0], value(start)), Math.min(ends.x[1], value(start + k))];
		if (x[1] > x[0]) zoom = x[0] === ends.x[0] && x[1] === ends.x[1] ? null : { x, y: null };
	}
	function onUp(e: PointerEvent) {
		if (fingers.delete(e.pointerId)) {
			if (fingers.size < 2) pinch = null;
			if (e.type === 'pointerup' && !fingers.size) {
				if (e.timeStamp - lastTap < 320) back();
				lastTap = e.timeStamp;
			}
			return;
		}
		const d = drag;
		drag = null;
		if (!d || !frame || e.type === 'pointercancel') return;
		const [wide, high] = [Math.abs(d.toX - d.x) > 8, Math.abs(d.toY - d.y) > 24];
		if (!wide && !high) return;
		const inX = (x: number) => Math.min(frame!.left + frame!.width, Math.max(frame!.left, x));
		const inY = (y: number) => Math.min(frame!.top + frame!.height, Math.max(frame!.top, y));
		const [a, b] = [spot(frame, plot, inX(Math.min(d.x, d.toX)), inY(Math.max(d.y, d.toY))), spot(frame, plot, inX(Math.max(d.x, d.toX)), inY(Math.min(d.y, d.toY)))];
		zoom = { x: wide ? [a[0], b[0]] : frame.x, y: high ? [a[1], b[1]] : null };
	}
	function onKey(e: KeyboardEvent) {
		if (!frame || e.metaKey || e.ctrlKey || e.altKey) return;
		const way = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
		if (way) {
			const from = reading?.px;
			let next: Reading | null = null;
			// The next one that isn't this one.
			for (let x = (from ?? (way > 0 ? frame.left - 1 : frame.left + frame.width + 1)) + way; x >= frame.left - 1 && x <= frame.left + frame.width + 1; x += way) {
				next = readAt(plot, shown, frame, x, reading?.rows[0]?.py ?? frame.top + frame.height / 2);
				if (next && (from === undefined || (next.px - from) * way > 0.01)) break;
				next = null;
			}
			if (next) reading = next;
		} else if (e.key === 'Escape' && (zoom || reading)) back();
		else return;
		e.preventDefault();
		e.stopPropagation();
	}
	const selection = $derived.by(() => {
		if (!drag || !frame) return null;
		const high = Math.abs(drag.toY - drag.y) > 24;
		const [x, to] = [Math.max(frame.left, Math.min(drag.x, drag.toX)), Math.min(frame.left + frame.width, Math.max(drag.x, drag.toX))];
		const [y, end] = high ? [Math.max(frame.top, Math.min(drag.y, drag.toY)), Math.min(frame.top + frame.height, Math.max(drag.y, drag.toY))] : [frame.top, frame.top + frame.height];
		return `left:${x}px;top:${y}px;width:${Math.max(0, to - x)}px;height:${Math.max(0, end - y)}px`;
	});

	// ---------------------------------------------------------------- the legend
	function toggle(slot: number) {
		if (!hidden.delete(slot)) hidden.add(slot);
		reading = null;
	}
	/** Only this one, and once more for all of them. */
	function alone(slot: number) {
		const was = plot.series.every((s) => hidden.has(s.slot) !== (s.slot === slot));
		hidden.clear();
		reading = null;
		if (was) return;
		for (const s of plot.series) if (s.slot !== slot) hidden.add(s.slot);
	}
	let hold: ReturnType<typeof setTimeout> | undefined;
	let held = false;
	function press(e: PointerEvent, slot: number) {
		held = false;
		clearTimeout(hold);
		if (e.pointerType !== 'mouse') hold = setTimeout(() => ((held = true), alone(slot)), 450);
	}
	const release = () => clearTimeout(hold);

	// ---------------------------------------------------------------- saving
	const [W, H] = [720, 450];
	let said = $state('');
	let busy = $state(false);
	const title = $derived(name.replace(/\.[^.]*$/, ''));

	function paper(): { frame: Frame; measure: ReturnType<typeof measureIn> } {
		const measure = measureIn(PAPER.font);
		return { frame: frameOf(plot, shown, frame!, logY, W, H, measure, true), measure };
	}
	function svg(): Blob {
		const { frame, measure } = paper();
		const { pen, done } = svgPen(W, H, PAPER);
		draw(pen, plot, shown, frame, PAPER, W, H, measure);
		return new Blob([done()], { type: 'image/svg+xml' });
	}
	function png(): Promise<Blob> {
		const c = document.createElement('canvas');
		[c.width, c.height] = [W * 2, H * 2];
		const ctx = c.getContext('2d')!;
		ctx.scale(2, 2);
		ctx.fillStyle = PAPER.surface;
		ctx.fillRect(0, 0, W, H);
		const { frame, measure } = paper();
		draw(canvasPen(ctx, PAPER.font), plot, shown, frame, PAPER, W, H, measure);
		return new Promise((done, fail) => c.toBlob((b) => (b ? done(b) : fail(new Error('This browser didn’t make a picture of it'))), 'image/png'));
	}
	async function run(what: () => Promise<string>) {
		if (busy) return;
		busy = true;
		said = '';
		try {
			said = await what();
		} catch (err) {
			said = err instanceof TypeError ? 'Can’t reach Cosmo. The rig may be off or restarting.' : (err as Error).message;
		}
		busy = false;
	}
	const save = (blob: () => Blob | Promise<Blob>, ext: string) => () =>
		run(async () => {
			const url = URL.createObjectURL(await blob());
			const a = document.createElement('a');
			[a.href, a.download] = [url, `${title}.${ext}`];
			a.click();
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
			return '';
		});
	const copy = () =>
		run(async () => {
			// Safari wants the promise: after waiting for the picture it's no longer from a tap.
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]).catch(() => {
				throw new Error('The browser didn’t let it be copied. Save it as PNG instead.');
			});
			return 'Copied.';
		});
	const keep = () =>
		run(async () => {
			const there = await (await fetch(`/cosmo/api?${new URLSearchParams({ action: 'locate', id: file!.key })}`)).json();
			if (!there.ok) throw new Error(there.error);
			const res = await fetch('/cosmo/api', { method: 'POST', headers: { 'Content-Type': 'image/png', 'x-filename': encodeURIComponent(`${title}.png`), 'x-folder-id': there.folder_id }, body: await png() });
			const d = await res.json().catch(() => ({}));
			if (!res.ok || !d.ok) throw new Error(d.error || `The site answered ${res.status}`);
			return 'Saved in the same folder.';
		});
</script>

<svelte:window bind:innerHeight={tall} onpointerdown={(e) => ys?.open && !ys.contains(e.target as Node) && (ys.open = false)} />

<div class="plot" class:full bind:this={box}>
	<div class="picks">
		{#if plot.kind !== 'histogram'}
			<label>x
				<select value={choice.x} onchange={(e) => choose({ x: e.currentTarget.value })}>
					<option value="">Row number</option>
					{#each columns as c (c.name)}<option>{c.name}</option>{/each}
				</select>
			</label>
		{/if}
		{#if numbers.length}
			<details bind:this={ys}>
				<summary>y <span>{choice.rows === 'count' || !choice.y.length ? 'Number of rows' : choice.y.join(', ')}</span></summary>
				<fieldset>
					<legend>What goes up</legend>
					{#each numbers as c (c.name)}
						<label><input type="checkbox" checked={choice.y.includes(c.name)} onchange={(e) => choose({ y: e.currentTarget.checked ? [...choice.y, c.name] : choice.y.filter((y) => y !== c.name), ...(choice.rows === 'count' && { rows: 'mean' }) })} />{c.name}</label>
					{/each}
				</fieldset>
			</details>
		{/if}
		{#if colors.length}
			<label>Color
				<select value={choice.color} onchange={(e) => choose({ color: e.currentTarget.value })}>
					<option value="">One color</option>
					{#each colors as c (c.name)}<option>{c.name}</option>{/each}
				</select>
			</label>
		{/if}
		<label>As
			<select value={choice.kind} onchange={(e) => choose({ kind: e.currentTarget.value as Choice['kind'] })}>
				{#each Object.entries(KINDS) as [k, label] (k)}<option value={k}>{label}</option>{/each}
			</select>
		</label>
		{#if plot.kind !== 'histogram'}
			<label>Rows with the same x
				<select value={choice.rows} onchange={(e) => choose({ rows: e.currentTarget.value as Choice['rows'] })}>
					{#each Object.entries(AGGREGATES) as [k, label] (k)}<option value={k}>{label}</option>{/each}
				</select>
			</label>
		{/if}
		<div class="checks">
			{#if plot.xScale !== 'bands' && plot.xScale !== 'date'}<label><input type="checkbox" checked={choice.logX} onchange={(e) => choose({ logX: e.currentTarget.checked })} />log x</label>{/if}
			{#if plot.kind !== 'histogram'}<label><input type="checkbox" checked={choice.logY} onchange={(e) => choose({ logY: e.currentTarget.checked })} />log y</label>{/if}
			{#if chosen}<button type="button" onclick={() => choose(first)}>As it opened</button>{/if}
		</div>
	</div>

	{#if plot.series.length > 1}
		<ul class="legend" aria-label="What’s shown. Double click or hold a name for only that one.">
			{#each plot.series as s (s.slot)}
				<li>
					<button type="button" aria-pressed={!hidden.has(s.slot)} title="Double click: only this one" onpointerdown={(e) => press(e, s.slot)} onpointerup={release} onpointercancel={release} onpointerleave={release} oncontextmenu={(e) => held && e.preventDefault()} onclick={() => !held && toggle(s.slot)} ondblclick={() => !held && alone(s.slot)}>
						<svg viewBox="-7 -7 14 14" aria-hidden="true">{#if look}<path d={mark(s.slot, 0, 0, 5)} fill={colorOf(s.slot, look)} />{/if}</svg>{s.name}
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	<div class="stage" bind:clientWidth={width} style:height="{height}px">
		{#if wrong}
			<p class="wrong">{wrong}</p>
		{:else}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_no_interactive_element_to_noninteractive_role -->
			<canvas
				bind:this={canvas}
				tabindex="0"
				role="img"
				aria-label="{plot.yName || choice.y.join(', ')} over {plot.xName}. The arrow keys read it out."
				onpointerdown={onDown}
				onpointermove={onMove}
				onpointerup={onUp}
				onpointercancel={onUp}
				onpointerleave={(e) => e.pointerType === 'mouse' && !drag && (reading = null)}
				ondblclick={back}
				onkeydown={onKey}
				onblur={() => (reading = null)}
			></canvas>
			{#if selection}<div class="zone" style={selection}></div>{/if}
			{#if reading && frame && look}
				{#if plot.kind === 'line' || plot.kind === 'histogram'}<div class="cross" style="left:{reading.px}px;top:{frame.top}px;height:{frame.height}px"></div>{/if}
				{#each reading.rows as r (r.slot)}
					{#if plot.kind !== 'bars' && r.py >= frame.top - 1 && r.py <= frame.top + frame.height + 1}<i style="left:{r.px}px;top:{r.py}px;background:{colorOf(r.slot, look)}"></i>{/if}
				{/each}
				<div class="reading" role="status" style="top:{frame.top}px;{reading.px > width / 2 ? `right:${width - reading.px + 14}px` : `left:${reading.px + 14}px`}">
					<strong>{reading.at}{#if reading.of}{' '}<small>{reading.of}</small>{/if}</strong>
					{#each reading.rows.slice(0, 10) as r (r.slot)}
						<div><svg viewBox="-7 -7 14 14" aria-hidden="true"><path d={mark(r.slot, 0, 0, 5)} fill={colorOf(r.slot, look)} /></svg><span><b>{r.text}</b> {plot.series.length > 1 ? r.name : ''}</span></div>
					{/each}
					{#if reading.rows.length > 10}<div>and {reading.rows.length - 10} more</div>{/if}
				</div>
			{/if}
		{/if}
	</div>

	{#each notes as n}<p>{n}</p>{/each}
	{#if !wrong}
		<div class="acts">
			{#if zoom}<button type="button" class="back" onclick={back}>All of it</button>{/if}
			<button type="button" onclick={save(svg, 'svg')} disabled={busy}>SVG</button>
			<button type="button" onclick={save(png, 'png')} disabled={busy}>PNG</button>
			<button type="button" onclick={copy} disabled={busy}>Copy</button>
			{#if file?.mine}<button type="button" onclick={keep} disabled={busy}>Save in Cosmo</button>{/if}
			<span role="status">{said}</span>
		</div>
	{/if}
</div>

<style>
	.plot { display: flex; flex-direction: column; font: 0.8rem/1.45 var(--ui-font); color: var(--mp-text); }
	.full { width: min(72rem, 100%); margin: 0 auto; }
	.picks { display: flex; flex-wrap: wrap; align-items: end; gap: 0.6rem 0.7rem; margin-bottom: 0.7rem; }
	.picks > label { display: grid; gap: 0.2rem; color: var(--mp-text-muted); font-size: 0.72rem; }
	select, summary { box-sizing: border-box; height: 2.2rem; max-width: 13rem; padding: 0 0.6rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background-color: var(--mp-bg-elevated); color: var(--mp-text); font: 0.8rem var(--ui-font); cursor: pointer; }
	/* Its own look: Safari's is white in the dark theme. */
	select { appearance: none; padding-right: 1.7rem; background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(-45deg, transparent 50%, currentColor 50%); background-position: right 0.95rem center, right 0.65rem center; background-size: 0.3rem 0.3rem; background-repeat: no-repeat; }
	details { position: relative; color: var(--mp-text-muted); font-size: 0.72rem; }
	summary { display: flex; align-items: center; gap: 0.5rem; list-style: none; color: var(--mp-text-muted); }
	summary::-webkit-details-marker { display: none; }
	summary::after { content: '▾'; margin-left: auto; }
	summary span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--mp-text); }
	fieldset { position: absolute; z-index: 3; top: calc(100% + 0.25rem); left: 0; width: max-content; min-width: 100%; max-width: 16rem; max-height: 17rem; overflow: auto; box-sizing: border-box; margin: 0; padding: 0.4rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg-elevated); box-shadow: 0 8px 24px rgb(0 0 0 / 0.18); }
	fieldset legend { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
	fieldset label, .checks label { display: flex; align-items: center; gap: 0.45rem; min-height: 2.2rem; padding: 0 0.3rem; color: var(--mp-text); font-size: 0.8rem; overflow-wrap: anywhere; cursor: pointer; }
	input { flex: none; width: 1.05rem; height: 1.05rem; margin: 0; accent-color: var(--mp-accent); }
	.checks { display: flex; align-items: center; gap: 0.5rem; }

	.legend { display: flex; flex-wrap: wrap; gap: 0 0.2rem; max-height: 8.5rem; overflow: auto; margin: 0 0 0.3rem; padding: 0; list-style: none; }
	.legend button { display: flex; align-items: center; gap: 0.4rem; min-height: 1.9rem; max-width: 16rem; padding: 0 0.5rem; border: 0; border-radius: 6px; background: none; color: var(--mp-text); font: 0.78rem var(--ui-font); text-align: left; overflow-wrap: anywhere; cursor: pointer; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; touch-action: manipulation; }
	.legend button:hover { background: var(--mp-bg-hover); }
	.legend button[aria-pressed='false'] { color: var(--mp-text-faint); text-decoration: line-through; }
	.legend button[aria-pressed='false'] svg { opacity: 0.3; }
	svg { flex: none; width: 0.85rem; height: 0.85rem; }

	.stage { position: relative; min-width: 0; }
	/* A finger up or down scrolls the page, sideways it reads. */
	canvas { display: block; width: 100%; height: 100%; touch-action: pan-y; cursor: crosshair; -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent; }
	.wrong { display: grid; place-content: center; height: 100%; box-sizing: border-box; margin: 0; padding: 0 1rem; border: 1px dashed var(--mp-border-strong); border-radius: var(--r-sm); text-align: center; font-size: 0.86rem; color: var(--mp-text-muted); }
	.zone, .cross, i, .reading { position: absolute; pointer-events: none; }
	.zone { background: color-mix(in srgb, var(--mp-text) 12%, transparent); }
	.cross { width: 1px; background: var(--mp-text-faint); }
	i { width: 9px; height: 9px; margin: -6.5px; border: 2px solid var(--mp-bg-elevated); border-radius: 50%; }
	.reading { z-index: 2; display: grid; gap: 0.1rem; max-width: min(15rem, 60%); padding: 0.45rem 0.65rem; border: 1px solid var(--mp-border-strong); border-radius: 8px; background: var(--mp-bg-elevated); font-size: 0.76rem; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
	.reading strong { font-weight: 600; }
	.reading small { margin-left: 0.5rem; font-size: inherit; font-weight: 400; color: var(--mp-text-muted); }
	.reading div { display: flex; align-items: baseline; gap: 0.35rem; line-height: 1.3; color: var(--mp-text-muted); }
	.reading svg { align-self: center; }
	.reading b { color: var(--mp-text); font-weight: 600; }

	p { margin: 0.4rem 0 0; font-size: 0.76rem; color: var(--mp-text-muted); }
	.acts { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-top: 0.7rem; }
	.acts button, .checks button { height: 2.1rem; padding: 0 0.75rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: none; color: var(--mp-text); font: 600 0.76rem var(--ui-font); cursor: pointer; }
	.acts button:hover:not(:disabled), .checks button:hover { border-color: var(--mp-accent); }
	.acts .back { border-color: var(--mp-accent); color: var(--mp-accent); }
	.acts span { color: var(--mp-text-muted); overflow-wrap: anywhere; }
	@media (max-width: 860px), (pointer: coarse) {
		/* The plot first: what to choose takes half the screen. */
		.picks { order: 1; display: grid; grid-template-columns: 1fr 1fr; margin: 1rem 0 0; }
		fieldset { position: static; max-width: none; margin-top: 0.3rem; box-shadow: none; }
		details[open] { grid-column: 1 / -1; }
		select, summary { width: 100%; max-width: none; height: 44px; font-size: 16px; }
		details { min-width: 0; align-self: end; }
		.checks { grid-column: 1 / -1; }
		fieldset label, .checks label { min-height: 44px; font-size: 0.92rem; }
		.legend button { min-height: 40px; font-size: 0.86rem; }
		.acts button, .checks button { height: 44px; }
	}
</style>
