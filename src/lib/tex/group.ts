/** Reads a {...} group starting at `i` (which must be '{'). Returns [content, index after '}']. */
export function readGroup(s: string, i: number): [string, number] {
	if (s[i] !== '{') return ['', i];
	let depth = 0;
	for (let j = i; j < s.length; j++) {
		const c = s[j];
		if (c === '\\') {
			j++;
			continue;
		}
		if (c === '{') depth++;
		else if (c === '}') {
			depth--;
			if (depth === 0) return [s.slice(i + 1, j), j + 1];
		}
	}
	return [s.slice(i + 1), s.length];
}
