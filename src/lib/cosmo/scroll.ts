/**
 * Scrolls the box something is in, and only that one. scrollIntoView also moves the page around it,
 * even where that is `overflow: hidden`, and nobody could scroll that back.
 */
export function scrollToward(el: Element, where: 'top' | 'bottom' = 'top', behavior: ScrollBehavior = 'auto') {
	let box = el.parentElement;
	while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
	if (!box) return el.scrollIntoView({ block: where === 'top' ? 'start' : 'end', behavior });
	const [a, b] = [el.getBoundingClientRect(), box.getBoundingClientRect()];
	box.scrollTo({ top: box.scrollTop + (where === 'top' ? a.top - b.top - 12 : a.bottom - b.bottom + 12), behavior });
}

/** For what's kept in its place while the page around it still grows: aborted once someone touches anything, or after a while. */
export function untouched(ms: number): AbortSignal {
	const stop = new AbortController();
	for (const e of ['wheel', 'touchstart', 'keydown', 'mousedown']) window.addEventListener(e, () => stop.abort(), { signal: stop.signal, passive: true });
	setTimeout(() => stop.abort(), ms);
	return stop.signal;
}
