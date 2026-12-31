/**
 * Keeps the screen on until the function it gives back is called. A phone that goes to sleep stops
 * recording and sending. Asked for again each time the page is back in view, because leaving it ends it.
 */
export function keepAwake(): () => void {
	let over = false;
	let lock: WakeLockSentinel | undefined;
	const ask = () => {
		if (document.visibilityState !== 'visible') return;
		void navigator.wakeLock
			?.request('screen')
			.then((l) => {
				if (over) void l.release();
				else lock = l;
			})
			.catch(() => {}); // the battery is low, or the browser can't
	};
	document.addEventListener('visibilitychange', ask);
	ask();
	return () => {
		over = true;
		document.removeEventListener('visibilitychange', ask);
		void lock?.release().catch(() => {});
	};
}
