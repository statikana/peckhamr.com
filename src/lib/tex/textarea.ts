/** What a textarea can't do by itself: be changed without losing its undo, and show a place in it. */
import { moved } from './place.ts';

/**
 * Changes it as if it was typed, in one step for undo. Setting its value would throw away everything
 * that could be undone. The cursor stays where it was in the text, and the text where it was on the
 * screen, also when the change is somewhere else.
 */
export function typeIn(box: HTMLTextAreaElement, from: number, to: number, text: string): void {
	const { selectionStart, selectionEnd, selectionDirection, scrollTop, scrollHeight } = box;
	const active = document.activeElement as HTMLElement | null;
	// A hidden one can't be typed in: on a phone the editor is behind a tab. Nothing is drawn in between.
	const hidden = box.offsetParent ? null : box.closest<HTMLElement>('.hidden');
	hidden?.classList.remove('hidden');
	box.focus({ preventScroll: true });
	// What was typed just before is a step of its own: moving the cursor ends it.
	box.setSelectionRange(0, 0);
	box.setSelectionRange(from, to);
	const value = box.value.slice(0, from) + text + box.value.slice(to);
	if (!document.execCommand(text ? 'insertText' : 'delete', false, text) || box.value !== value) {
		box.value = value;
		box.dispatchEvent(new Event('input', { bubbles: true }));
	}
	const edit = { from, cut: to - from, put: text.length };
	box.setSelectionRange(moved(selectionStart, edit, 'after'), moved(selectionEnd, edit, 'after'), selectionDirection);
	box.scrollTop = scrollTop + (selectionStart > from ? box.scrollHeight - scrollHeight : 0);
	if (active !== box) {
		box.blur();
		active?.focus({ preventScroll: true });
	}
	hidden?.classList.add('hidden');
}

/** Scrolls to a place in it, a few lines from the top. Its lines wrap, so they can't be counted: a twin with the same text up to there is as high as the place is deep. */
export function scrollTo(box: HTMLTextAreaElement, at: number): void {
	const twin = document.createElement('div');
	const style = getComputedStyle(box);
	for (const k of ['font', 'letterSpacing', 'padding', 'tabSize'] as const) twin.style[k] = style[k];
	twin.style.cssText += `;position:absolute;visibility:hidden;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:break-word;width:${box.clientWidth}px`;
	twin.textContent = box.value.slice(0, at);
	document.body.append(twin);
	box.scrollTop = twin.clientHeight - 5 * (parseFloat(style.lineHeight) || 20);
	twin.remove();
}
