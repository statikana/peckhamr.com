<script lang="ts">
	import { onMount } from 'svelte';

	interface Props {
		toast: (msg: string, kind?: 'ok' | 'err' | 'info') => void;
	}
	let { toast }: Props = $props();

	type Status = 'checking' | 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on';
	let status = $state<Status>('checking');
	let busy = $state(false);
	let publicKey = $state('');

	async function api(body: Record<string, unknown>) {
		const res = await fetch('/cosmo/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
		if (!res.ok || data.ok === false) throw new Error(String(data.error || `HTTP ${res.status}`));
		return data;
	}

	function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
		const pad = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
		const bin = atob(pad);
		const out = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
		return out;
	}

	function isIos() {
		return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	}

	function deviceLabel() {
		const ua = navigator.userAgent;
		const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Device';
		const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
		return br ? `${os} ${br}` : os;
	}

	async function registration(): Promise<ServiceWorkerRegistration> {
		const existing = await navigator.serviceWorker.getRegistration('/');
		if (existing) return existing;
		return navigator.serviceWorker.register('/sw.js');
	}

	async function refresh() {
		if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
			status = isIos() ? 'ios-install' : 'unsupported';
			return;
		}
		if (Notification.permission === 'denied') {
			status = 'denied';
			return;
		}
		try {
			const reg = await registration();
			const sub = await reg.pushManager.getSubscription();
			const data = await api({ action: 'push_status', endpoint: sub?.endpoint || '' });
			publicKey = String(data.public_key || '');
			status = sub && data.subscribed && Notification.permission === 'granted' ? 'on' : 'off';
		} catch {
			status = 'unsupported';
		}
	}

	async function turnOn() {
		busy = true;
		try {
			const perm = await Notification.requestPermission();
			if (perm !== 'granted') {
				status = perm === 'denied' ? 'denied' : 'off';
				return;
			}
			const reg = await registration();
			await navigator.serviceWorker.ready;
			let sub = await reg.pushManager.getSubscription();
			// A subscription made with some other key can't receive our pushes: replace it.
			const key = keyBytes(publicKey);
			const current = sub?.options.applicationServerKey;
			if (sub && current && !sameBytes(new Uint8Array(current), key)) {
				await sub.unsubscribe();
				sub = null;
			}
			sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
			await api({ action: 'push_subscribe', subscription: sub.toJSON(), device_label: deviceLabel() });
			status = 'on';
			toast('Notifications on for this device', 'ok');
		} catch (e) {
			toast(`Couldn’t turn on notifications: ${e instanceof Error ? e.message : e}`, 'err');
		} finally {
			busy = false;
		}
	}

	function sameBytes(a: Uint8Array, b: Uint8Array) {
		return a.length === b.length && a.every((v, i) => v === b[i]);
	}

	async function turnOff() {
		busy = true;
		try {
			const reg = await registration();
			const sub = await reg.pushManager.getSubscription();
			if (sub) {
				await api({ action: 'push_unsubscribe', endpoint: sub.endpoint });
				await sub.unsubscribe().catch(() => false);
			}
			status = 'off';
			toast('Notifications off for this device', 'info');
		} catch (e) {
			toast(`Couldn’t turn off notifications: ${e instanceof Error ? e.message : e}`, 'err');
		} finally {
			busy = false;
		}
	}

	onMount(() => {
		void refresh();
	});
</script>

{#if status !== 'checking'}
	<div class="push-bar" class:on={status === 'on'}>
		<span class="push-icon" aria-hidden="true">{status === 'on' ? '🔔' : '🔕'}</span>
		<span class="push-text">
			{#if status === 'on'}
				This device gets a notification when files arrive through an upload link, or something is wrong with the rig.
			{:else if status === 'off'}
				Get a notification on this device when files arrive through an upload link, or something is wrong with the rig.
			{:else if status === 'denied'}
				Notifications are blocked for this site. Allow them in your browser’s site settings to get them.
			{:else if status === 'ios-install'}
				To get notifications on iPhone or iPad, add this site to your Home Screen (Share, then Add to Home Screen) and open it from there.
			{:else}
				This browser can’t receive notifications.
			{/if}
		</span>
		{#if status === 'off'}
			<button type="button" class="push-btn primary" onclick={turnOn} disabled={busy || !publicKey}>{busy ? 'Turning on…' : 'Turn on'}</button>
		{:else if status === 'on'}
			<button type="button" class="push-btn" onclick={turnOff} disabled={busy}>{busy ? '…' : 'Turn off'}</button>
		{/if}
	</div>
{/if}

<style>
	.push-bar {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		margin: 0 0 0.75rem;
		padding: 0.55rem 0.7rem;
		border: 1px solid var(--mp-border);
		border-radius: var(--r-sm);
		background: var(--mp-bg-elevated);
		font-size: 0.8rem;
		color: var(--mp-text-muted);
	}
	.push-bar.on {
		color: var(--mp-text);
	}
	.push-icon {
		flex: none;
	}
	.push-text {
		flex: 1;
		min-width: 0;
	}
	.push-btn {
		flex: none;
		padding: 0.4rem 0.75rem;
		border-radius: var(--r-sm);
		border: 1px solid var(--mp-border-strong);
		background: var(--mp-bg);
		color: var(--mp-text);
		font-family: var(--ui-font);
		font-size: 0.78rem;
		cursor: pointer;
	}
	.push-btn.primary {
		background: var(--mp-btn-bg);
		color: var(--mp-btn-fg);
		border-color: var(--mp-btn-bg);
		font-weight: 600;
	}
	.push-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
