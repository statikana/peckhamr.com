<script lang="ts">
	import { isLocalDevHost } from '../../apps.ts';
	import ManaSymbol from '../ManaSymbol.svelte';
	import type { MagicClient } from './magicClient.svelte.ts';

	let { m }: { m: MagicClient } = $props();

	let name = $state('');
	// svelte-ignore state_referenced_locally
	let code = $state(m.invite);
	const invited = $derived(m.invite !== '');
	const local = isLocalDevHost(window.location.host);
	const signIn = (provider: string) => `/api/auth?action=login&provider=${provider}&next=/magic`;
</script>

{#snippet guest()}
	<form
		onsubmit={(e) => {
			e.preventDefault();
			void m.enterAsGuest(name, code);
		}}
	>
		<label class="l-field">Your name<input type="text" maxlength="32" autocomplete="nickname" bind:value={name} /></label>
		{#if !invited}
			<label class="l-field">Invite code<input type="text" class="code" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" bind:value={code} /></label>
		{/if}
		<button type="submit" class="t-btn" class:main={invited} class:l-big={invited} disabled={m.busy !== '' || !name.trim()}>
			{m.busy === 'guest' ? 'Joining...' : code.trim() ? 'Join the game' : 'Look around as a guest'}
		</button>
	</form>
{/snippet}

{#snippet accounts()}
	<div class="accounts">
		<a class="t-btn" class:main={!invited} href={signIn('google')} onclick={() => m.rememberInvite()}>Continue with Google</a>
		<a class="t-btn" class:main={!invited} href={signIn('github')} onclick={() => m.rememberInvite()}>Continue with GitHub</a>
	</div>
{/snippet}

<section class="welcome">
	<div class="mana" aria-hidden="true">{#each ['W', 'U', 'B', 'R', 'G'] as c}<ManaSymbol symbol={c} size={26} />{/each}</div>
	{#if invited}
		<h1>You're invited to a game of Commander</h1>
		<p class="lead">Game code <b>{m.invite}</b>. Type a name and you're in.</p>
		<div class="l-box">{@render guest()}</div>
		<p class="or">Or sign in to play with your own decks</p>
		{@render accounts()}
	{:else}
		<h1>Commander, with the rules handled for you</h1>
		<p class="lead">Play against friends or bots, right in the browser.</p>
		{@render accounts()}
		<p class="or">Got an invite? No account needed.</p>
		<div class="l-box">{@render guest()}</div>
	{/if}

	{#if local}
		<p class="or">Local test accounts</p>
		<div class="t-row">
			{#each ['Jace', 'Liliana', 'Chandra', 'Teferi'] as who}
				<button type="button" class="t-btn quiet" onclick={() => m.devLogin(who)}>{who}</button>
			{/each}
		</div>
	{/if}
</section>

<style>
	.welcome {
		display: flex;
		flex-direction: column;
		align-items: center;
		width: min(27rem, 100%);
		margin: auto;
		padding: 1rem 0 3rem;
		text-align: center;
	}
	.mana {
		display: flex;
		gap: 0.45rem;
		margin-bottom: 1.4rem;
	}
	h1 {
		margin: 0;
		font: 400 clamp(2.3rem, 1.7rem + 2.6vw, 3.3rem) / 1.04 var(--serif);
		letter-spacing: -0.02em;
		text-wrap: balance;
	}
	.lead {
		margin: 0.9rem 0 1.6rem;
		color: var(--t-body);
		line-height: 1.5;
	}
	.accounts {
		display: grid;
		gap: 0.6rem;
		width: 100%;
	}
	.accounts .t-btn {
		min-height: 3rem;
		color: var(--t-ink);
		font-size: 1rem;
	}
	.accounts .main {
		color: #fff;
	}
	.or {
		margin: 1.8rem 0 0.7rem;
		color: var(--t-soft);
		font-size: 0.9rem;
	}
	.l-box {
		width: 100%;
	}
	form {
		display: grid;
		gap: 0.8rem;
		text-align: left;
	}
	form .t-btn {
		min-height: 2.9rem;
	}
	.code {
		text-transform: uppercase;
	}
	@media (max-width: 700px) {
		.welcome {
			margin: 1rem auto auto;
		}
	}
</style>
