/**
 * JSON as a tree (JsonView.svelte), with every value as the file writes it. JSON.parse alone would
 * round long numbers, drop repeated keys and move keys that are numbers to the front.
 */
export interface JsonNode {
	/** As written, without the quotes. Items of a list have none. */
	key?: string;
	kind: 'object' | 'array' | 'string' | 'number' | 'word';
	/** A plain value, as written. */
	raw: string;
	children: JsonNode[];
}

/** Null when it isn't JSON: comments, half a file, or nested too deep to walk. */
export function jsonTree(text: string): JsonNode | null {
	const src = text.replace(/^\uFEFF/, '');
	try {
		JSON.parse(src);
		return read(src);
	} catch {
		return null;
	}
}

/** Only for text JSON.parse accepts, so nothing is checked again. */
function read(src: string): JsonNode {
	const token = /\s*([[\]{},:]|"(?:[^"\\]|\\.)*"|[^\s[\]{},:"]+)/y;
	const next = () => token.exec(src)![1];
	const value = (t: string): JsonNode => {
		if (t !== '{' && t !== '[') return { kind: t[0] === '"' ? 'string' : /[-\d]/.test(t[0]) ? 'number' : 'word', raw: t, children: [] };
		const children: JsonNode[] = [];
		const end = t === '{' ? '}' : ']';
		for (let n = next(); n !== end; n = next()) {
			if (n === ',') n = next();
			if (t === '[') children.push(value(n));
			else {
				next(); // the colon
				children.push({ ...value(next()), key: n.slice(1, -1) });
			}
		}
		return { kind: t === '{' ? 'object' : 'array', raw: '', children };
	};
	return value(next());
}
