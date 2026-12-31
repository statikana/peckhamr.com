/**
 * Keeps the screen on until the returned function is called. A browser lets go of it whenever the page is out of sight,
 * and may refuse at first (a phone that saves power): asked again when the page is back, and on a tap.
 */
export function stayAwake(tell: (on: boolean) => void): () => void {
	let lock: WakeLockSentinel | null = null;
	let over = false;
	let asking = false;
	async function ask() {
		if (over || asking || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
		asking = true;
		lock = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
		asking = false;
		if (over) void lock?.release();
		else tell(!!lock);
	}
	void ask();
	document.addEventListener('visibilitychange', ask);
	document.addEventListener('pointerup', ask);
	return () => {
		over = true;
		document.removeEventListener('visibilitychange', ask);
		document.removeEventListener('pointerup', ask);
		void lock?.release();
	};
}
