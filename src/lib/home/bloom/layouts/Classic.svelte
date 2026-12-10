<script lang="ts">
	import BloomShell from '../BloomShell.svelte';
	import { dateRange, experience, jobs, profile, projects, skills } from '../../content';

	// Featured: the two flagship builds side by side.
	const featured = projects.filter((p) => p.featured);
	const rest = projects.filter((p) => !p.featured);
	const year = (s: string) => s.match(/\d{4}/)?.[0] ?? s;
	// 6-column bento: fill every row with no orphan card, whatever the count.
	// n%3==0 → all thirds; n%3==2 → last two halves; n%3==1 → last four halves.
	function wide(i: number, n: number): boolean {
		const r = n % 3;
		return (r === 2 && i >= n - 2) || (r === 1 && i >= n - 4);
	}
</script>

<BloomShell>
	<section class="hero">
		<h1 class="name b-serif">
			<span>{profile.first}</span>
			<span class="last"><em class="b-grad">{profile.last}</em></span>
		</h1>
		<div class="hero-foot">
			<p class="statement">
				Computer engineer at the <strong>University of Michigan</strong>, <em class="b-serif b-grad">animating</em> hardware and <em class="b-serif b-grad">building</em> tools.
			</p>
			<div class="ctas">
				<a class="b-btn solid" href={profile.resume}>Read my résumé <span aria-hidden="true">→</span></a>
				<a class="b-btn" href="mailto:{profile.email}">{profile.email}</a>
			</div>
		</div>
	</section>

	<div class="b-ticker" aria-hidden="true">
		<div class="b-track">
			{#each [0, 1] as copy (copy)}
				{#each skills as s (s + copy)}<span>{s}</span><span class="star">✦</span>{/each}
			{/each}
		</div>
	</div>

	<section id="work" class="block">
		<div class="head">
			<h2 class="b-h2">Selected work</h2>
			<p class="b-kicker">{projects.length} projects</p>
		</div>
		<div class="bento">
			{#each featured as p, i (p.name)}
				<article class="card feature b-card {i === 0 ? 'b-dark' : 'b-gradcard'}">
					<div class="card-top">
						<span class="idx b-serif">0{i + 1}</span>
						<span class="stickers">{#each p.stack as t (t)}<span class="b-sticker">{t}</span>{/each}</span>
					</div>
					<h3 class="b-serif">{p.name}</h3>
					<p class="b-rich">{@html p.descHtml}</p>
					<div class="b-links">
						{#each p.links as l (l.href)}
							<a href={l.href} target={l.external ? '_blank' : undefined} rel={l.external ? 'noopener' : undefined}>{l.label} ↗</a>
						{/each}
					</div>
				</article>
			{/each}
			{#each rest as p, i (p.name)}
				<article class="card b-card t{(i % 5) + 1}" class:wide={wide(i, rest.length)}>
					<div class="card-top">
						<span class="idx b-serif">0{featured.length + i + 1}</span>
						<span class="b-sticker">{p.short}</span>
					</div>
					<h3>{p.name}</h3>
					<p class="b-rich">{@html p.descHtml}</p>
					<div class="b-links">
						{#each p.links as l (l.href)}
							<a href={l.href} target={l.external ? '_blank' : undefined} rel={l.external ? 'noopener' : undefined}>{l.label} ↗</a>
						{/each}
					</div>
				</article>
			{/each}
		</div>
	</section>

	<section id="experience" class="block">
		<div class="head">
			<h2 class="b-h2">Experience</h2>
			<p class="b-kicker">Engineering &amp; leadership</p>
		</div>
		<ol class="xp">
			{#each experience as e (e.role)}
				<li>
					<span class="xp-year b-serif">{year(e.start)}</span>
					<div>
						<h3>{e.role}</h3>
						<p class="xp-org">{e.org}</p>
						<p class="xp-desc">{e.desc}</p>
					</div>
					<span class="xp-range">{dateRange(e)}</span>
				</li>
			{/each}
		</ol>
	</section>

	<section class="block">
		<div class="head">
			<h2 class="b-h2">Also worked</h2>
			<p class="b-kicker">Where I learned to show up</p>
		</div>
		<div class="jobs">
			{#each jobs as j, i (j.company)}
				<article class="b-card t{[2, 3, 1][i % 3]}">
					<span class="jobs-co b-serif">{j.company}</span>
					<span class="jobs-role">{j.role}</span>
					<span class="jobs-date">{dateRange(j)}</span>
				</article>
			{/each}
		</div>
	</section>
</BloomShell>

<style>
	.hero {
		padding: clamp(3rem, 8vw, 6rem) 0 clamp(2.5rem, 6vw, 4rem);
	}
	.name {
		margin: 0;
		font-size: clamp(4rem, 15.5vw, 12.5rem);
		line-height: 0.86;
		letter-spacing: -0.035em;
	}
	.name span {
		display: block;
	}
	.last {
		padding-left: clamp(1.5rem, 12vw, 11rem);
	}
	.hero-foot {
		display: grid;
		grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
		gap: 2rem;
		align-items: end;
		margin-top: clamp(2rem, 5vw, 3.5rem);
	}
	.statement {
		margin: 0;
		font-size: clamp(1.25rem, 2.4vw, 1.75rem);
		line-height: 1.35;
		font-weight: 500;
		color: var(--body);
	}
	.statement strong {
		color: var(--ink);
	}
	.statement em {
		font-size: 1.12em;
	}
	.ctas {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		justify-content: flex-end;
	}
	.block {
		padding-top: clamp(4rem, 9vw, 6.5rem);
		scroll-margin-top: 1rem;
	}
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
		margin-bottom: 2rem;
	}
	.bento {
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		gap: 1rem;
	}
	.card {
		grid-column: span 2;
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
		padding: 1.5rem;
		transition: transform 0.2s ease;
	}
	.card:hover {
		transform: translateY(-4px) rotate(-0.4deg);
	}
	.card.wide,
	.card.feature {
		grid-column: span 3;
	}
	.card.feature {
		min-height: 19rem;
		padding: 1.9rem;
	}
	.card-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
	}
	.stickers {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		justify-content: flex-end;
	}
	.idx {
		font-size: 1.7rem;
		line-height: 1;
		opacity: 0.55;
	}
	.feature .idx {
		font-size: 3.2rem;
	}
	.card h3 {
		margin: 0;
		font-size: 1.2rem;
		font-weight: 600;
	}
	.feature h3 {
		margin-top: auto;
		font-size: clamp(1.9rem, 3.4vw, 2.7rem);
		line-height: 1.05;
		font-weight: 400;
	}
	.card p {
		margin: 0;
		font-size: 0.93rem;
		line-height: 1.55;
	}
	.feature p {
		opacity: 0.85;
	}
	.card :global(.b-links) {
		margin-top: auto;
		padding-top: 0.3rem;
	}
	.xp {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.xp li {
		display: grid;
		grid-template-columns: 7.5rem minmax(0, 1fr) auto;
		gap: 1.5rem;
		padding: 1.6rem 0;
		border-top: 1px solid var(--line);
		transition: padding-left 0.25s ease;
	}
	.xp li:hover {
		padding-left: 0.75rem;
	}
	.xp-year {
		font-size: 2.4rem;
		line-height: 0.9;
		color: var(--soft);
	}
	.xp li:hover .xp-year {
		color: var(--hot);
	}
	.xp h3 {
		margin: 0;
		font-size: 1.2rem;
	}
	.xp-org {
		margin: 0.2rem 0 0.6rem;
		color: var(--hot);
		font-weight: 500;
		font-size: 0.92rem;
	}
	.xp-desc {
		margin: 0;
		max-width: 44rem;
		line-height: 1.6;
		color: var(--body);
	}
	.xp-range {
		font-size: 0.8rem;
		color: var(--soft);
		white-space: nowrap;
		padding-top: 0.35rem;
	}
	.jobs {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 1rem;
	}
	.jobs article {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 1.3rem 1.5rem;
		border-radius: 24px;
	}
	.jobs-co {
		font-size: 1.8rem;
		line-height: 1.1;
	}
	.jobs-role {
		font-weight: 600;
		font-size: 0.95rem;
	}
	.jobs-date {
		font-size: 0.8rem;
		color: var(--soft);
	}
	@media (max-width: 900px) {
		.hero-foot {
			grid-template-columns: 1fr;
		}
		.ctas {
			justify-content: flex-start;
		}
		.card,
		.card.wide,
		.card.feature {
			grid-column: span 6;
		}
		.jobs {
			grid-template-columns: 1fr;
		}
	}
	@media (max-width: 640px) {
		.xp li {
			grid-template-columns: 1fr;
			gap: 0.5rem;
		}
	}
</style>
