/** The turns of a conversation as the page has them, and what a line from the server does to them. */
import type { AskSource } from '../server/search/ask';
import type { AskTurn, Change, Conversation } from '../server/search/conversations';

export interface Photo {
	blob: Blob;
	/** To show it with. */
	url: string;
}
export interface Shown extends AskTurn {
	/** On its way to the server. */
	sending?: boolean;
	/** Its photo as it was taken here, which needn't come back from the server. */
	own?: Photo;
}

export const isLive = (t: Pick<AskTurn, 'state'>) => t.state === 'looking' || t.state === 'writing';

/**
 * An answer is typeset again whenever its text or its sources change, math and all. So nothing is touched
 * that stays the same, and sources that are only fewer, once the server knows which ones the answer names,
 * are left as they are.
 */
function update(turn: Shown, { sources, ...news }: Partial<AskTurn>) {
	const has = (s: AskSource) => turn.sources.some((h) => h.n === s.n && h.id === s.id && h.at === s.at);
	if (sources && !sources.every(has)) turn.sources = sources;
	Object.assign(turn, news);
}

/** Takes in a line. Text that comes after what's there is given to `more`, which may gather it. */
export function take(turns: Shown[], line: Conversation | Change, more: (turn: Shown, text: string) => void): void {
	if (!('turns' in line)) {
		const { text, ...news } = line;
		const turn = turns.find((t) => t.n === line.n);
		if (turn && Object.keys(news).length > 1) update(turn, news);
		if (turn && text) more(turn, text);
		return;
	}
	for (const t of line.turns) {
		const at = turns.findIndex((x) => x.n >= t.n);
		if (turns[at]?.n === t.n) update(turns[at], { ...t, sending: false } as Shown);
		else turns.splice(at < 0 ? turns.length : at, 0, t);
	}
}
