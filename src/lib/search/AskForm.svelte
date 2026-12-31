<script lang="ts">
	import { tick } from 'svelte';
	import type { CourseMeta } from '../notes/organization';
	import { choosePhotos } from '../photo';
	import { aboutName, aboutOf, isOneThing } from './about';
	import { asker } from './asker.svelte';

	/** The next question: what's typed, a photo with it, and what it's about. */
	let { courses, onsent }: { courses: CourseMeta[]; onsent: () => void } = $props();

	let field = $state<HTMLTextAreaElement | null>(null);
	const touch = () => matchMedia('(pointer: coarse)').matches;
	// A new one can be typed right away, except where that would bring up the keyboard.
	$effect(() => {
		if (!asker.id && !touch()) field?.focus({ preventScroll: true });
	});

	async function send() {
		if (!asker.ready) return;
		asker.send();
		if (touch()) field?.blur(); // the answer needs the room
		await tick();
		onsent();
	}
</script>

<form onsubmit={(e) => (e.preventDefault(), send())}>
	{#if asker.problem}<p class="say err" role="alert">{asker.problem}</p>
	{:else if asker.subject.why}<p class="say">{asker.subject.why}{asker.subject.soon ? ' You can ask already, and the answer comes after that.' : ''}</p>
	{:else if asker.subject.note}<p class="say">{asker.subject.note}</p>{/if}
	<div class="what">
		{#if asker.photo || asker.fitting}
			<div class="photo">
				{#if asker.photo}<img src={asker.photo.url} alt="Goes with your question" />{/if}
				<button type="button" aria-label="Take the photo off" disabled={asker.fitting} onclick={() => asker.detach()}>✕</button>
			</div>
		{/if}
		<textarea
			bind:this={field}
			bind:value={asker.draft}
			rows="2"
			maxlength="2000"
			placeholder={asker.photo ? 'Where did we cover this?' : isOneThing(asker.about) ? 'Ask about it' : 'Ask about anything'}
			aria-label="Your question"
			enterkeyhint="send"
			onkeydown={(e) => {
				if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
				e.preventDefault();
				void send();
			}}
		></textarea>
	</div>
	<div class="row">
		<button type="button" class="cv-btn" onclick={async () => asker.attach((await choosePhotos())[0])}>Photo</button>
		{#if isOneThing(asker.about)}
			<span class="about">
				<span>About {asker.subject.name || `that ${aboutOf(asker.about).kind}`}</span>
				<button type="button" aria-label="Ask about everything instead" onclick={() => asker.choose('')}>✕</button>
			</span>
		{:else}
			<select value={asker.about} onchange={(e) => asker.choose(e.currentTarget.value)} aria-label="About">
				<option value="">Everything</option>
				<option value="notes">{aboutName('notes')}</option>
				{#each courses as c (c.key)}<option value="course:{c.key}">{c.code}</option>{/each}
				{#if aboutOf(asker.about).kind === 'course' && !courses.some((c) => c.key === aboutOf(asker.about).id)}<option value={asker.about}>{aboutName(asker.about)}</option>{/if}
			</select>
		{/if}
		{#if asker.busy}<button type="button" class="cv-btn" onclick={() => asker.stop()}>Stop</button>{:else}<button type="submit" class="cv-btn main" disabled={!asker.ready}>Ask</button>{/if}
	</div>
</form>

<style>
	form { flex: none; width: min(48rem, 100%); box-sizing: border-box; margin: 0 auto; padding: 0.7rem 0.9rem; }
	.say { margin: 0 0 0.5rem; font-size: 0.82rem; line-height: 1.45; color: var(--mp-text-muted); }
	.err { color: var(--mp-red); }
	.what { display: flex; align-items: flex-start; gap: 0.6rem; }
	textarea { flex: 1; min-width: 0; box-sizing: border-box; padding: 0.7rem 0.8rem; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg-elevated); color: var(--mp-text); font: 1rem/1.45 var(--ui-font); resize: vertical; }
	.photo { position: relative; flex: none; width: 4.4rem; height: 4.4rem; border-radius: var(--r-sm); background: var(--mp-bg-subtle); }
	.photo img { display: block; width: 100%; height: 100%; object-fit: cover; border-radius: inherit; }
	.photo button { position: absolute; top: -0.5rem; right: -0.5rem; width: 1.7rem; height: 1.7rem; padding: 0; border: 1px solid var(--mp-border-strong); border-radius: 50%; background: var(--mp-bg-elevated); color: var(--mp-text); font-size: 0.7rem; cursor: pointer; }
	/* The finger's part is bigger than what's seen of it. */
	.photo button::after { content: ''; position: absolute; inset: -0.6rem; }
	.row { display: flex; align-items: center; gap: 0.5rem; margin-top: 0.5rem; }
	.row > :last-child { margin-left: auto; }
	select, .about { min-width: 0; border: 1px solid var(--mp-border-strong); border-radius: var(--r-sm); background: var(--mp-bg-elevated); color: var(--mp-text); font-size: 0.8rem; }
	select { padding: 0.42rem 0.5rem; }
	.about { display: flex; align-items: center; background: var(--mp-bg-subtle); }
	.about span { padding: 0.42rem 0 0.42rem 0.7rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.about button { flex: none; align-self: stretch; min-width: 2.2rem; border: 0; background: none; color: var(--mp-text-muted); cursor: pointer; }
	.about button:hover { color: var(--mp-accent); }
	@media (max-width: 860px) {
		form { padding-top: 0.5rem; }
		.row .cv-btn, select, .about { min-height: 2.75rem; }
		.row .cv-btn { padding-inline: 1rem; font-size: 0.86rem; }
		select { font-size: 1rem; }
		.about { font-size: 0.86rem; }
		.about button { min-width: 2.75rem; }
	}
</style>
