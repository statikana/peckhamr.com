<script lang="ts">
	/** Game log and chat, out of the way until asked for. */
	import ManaText from '../ManaText.svelte';
	import type { MagicChatMessage } from '../types.ts';
	import { feedTailTrigger, stickyBottom } from '../ui/stickyScroll.ts';
	import type { TableController } from './tableController.svelte.ts';
	import { plain } from './text.ts';

	let {
		t,
		tab = $bindable('log'),
		messages,
		onSend,
		onClose
	}: {
		t: TableController;
		tab?: 'log' | 'chat';
		messages: MagicChatMessage[];
		onSend: (text: string) => void | Promise<void>;
		onClose: () => void;
	} = $props();

	let draft = $state('');
	let nonce = $state(0);

	function submit(e: SubmitEvent): void {
		e.preventDefault();
		if (!draft.trim()) return;
		void onSend(draft.trim());
		draft = '';
		nonce++;
	}
</script>

<aside aria-label="Log and chat">
	<header>
		<div role="tablist">
			<button type="button" role="tab" aria-selected={tab === 'log'} onclick={() => (tab = 'log')}>Log</button>
			<button type="button" role="tab" aria-selected={tab === 'chat'} onclick={() => (tab = 'chat')}>Chat</button>
		</div>
		<button type="button" class="t-btn quiet" onclick={onClose}>Close</button>
	</header>
	{#key tab}
		<div class="feed" use:stickyBottom={{ trigger: tab === 'log' ? feedTailTrigger(t.gs.log) : feedTailTrigger(messages), forceNonce: nonce, resetKey: tab }}>
			{#if tab === 'log'}
				{#each t.gs.log as e, i (e.id)}
					{#if i === 0 || e.turn !== t.gs.log[i - 1].turn}<h3>Turn {e.turn}</h3>{/if}
					<p class={e.kind}><ManaText text={plain(e.text)} size={13} /></p>
				{/each}
			{:else}
				{#each messages as m (m.id)}<p><b>{m.username}</b> {m.message}</p>{:else}<p>No messages yet.</p>{/each}
			{/if}
		</div>
	{/key}
	{#if tab === 'chat'}
		<form onsubmit={submit}>
			<input type="text" placeholder="Say something" aria-label="Message" bind:value={draft} />
			<button type="submit" class="t-btn main">Send</button>
		</form>
	{/if}
</aside>

<style>
	aside {
		position: fixed;
		inset: 0 0 0 auto;
		z-index: 80;
		display: flex;
		flex-direction: column;
		width: min(22rem, 100vw);
		border-left: 1px solid var(--t-line);
		background: var(--t-solid);
		box-shadow: -20px 0 50px -20px rgba(6, 2, 14, 0.7);
		animation: open 0.2s ease-out;
	}
	@keyframes open {
		from {
			transform: translateX(100%);
		}
	}
	header {
		display: flex;
		justify-content: space-between;
		padding: 0.7rem 0.8rem;
	}
	[role='tab'] {
		padding: 0.2rem 0.7rem;
		border: 0;
		background: none;
		color: var(--t-soft);
		font: 400 1.35rem var(--serif);
		cursor: pointer;
	}
	[role='tab'][aria-selected='true'] {
		color: var(--t-ink);
		box-shadow: inset 0 -2px var(--t-hot);
	}
	.feed {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 0 1.1rem 1rem;
	}
	.feed p {
		margin: 0.45rem 0;
		color: var(--t-body);
		font-size: 0.86rem;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}
	.feed p.cast {
		color: var(--t-ink);
	}
	.feed p.life,
	.feed p.combat {
		color: var(--t-hot);
	}
	h3 {
		margin: 1rem 0 0.2rem;
		font: 400 1.1rem var(--serif);
	}
	form {
		display: flex;
		gap: 0.5rem;
		padding: 0.7rem 0.8rem calc(0.8rem + env(safe-area-inset-bottom));
	}
	form input {
		flex: 1;
		min-width: 0;
	}
</style>
