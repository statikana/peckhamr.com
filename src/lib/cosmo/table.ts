/** CSV and TSV files as a table (TableView.svelte). */
export interface Table {
	/** Column names, or null when the first row is already data. */
	head: string[] | null;
	rows: string[][];
	columns: number;
}

/** The separator the first lines use most, outside quotes. Excel writes ; in some countries. */
function separator(text: string, name: string): string {
	if (/\.tsv$/i.test(name)) return '\t';
	const start = text.slice(0, 4096).replace(/"[^"]*"/g, '').split(/\r?\n/, 5).join('\n');
	const count = (c: string) => start.split(c).length;
	return [',', ';', '\t', '|'].reduce((best, c) => (count(c) > count(best) ? c : best));
}

/** `cut`: the text stops somewhere in the file, so its last row may be half a row and is left out. */
export function parseTable(text: string, name: string, cut = false): Table {
	const src = text.replace(/^\uFEFF/, '');
	const sep = separator(src, name);
	const rows: string[][] = [];
	let row: string[] = [];
	let i = 0;
	const endRow = () => {
		if (row.length > 1 || row[0] !== '') rows.push(row);
		row = [];
	};
	while (i < src.length) {
		let cell = '';
		if (src[i] === '"') {
			i++;
			while (i < src.length) {
				const q = src.indexOf('"', i);
				const to = q < 0 ? src.length : q;
				cell += src.slice(i, to);
				i = to + 1;
				if (src[i] !== '"') break;
				cell += '"';
				i++;
			}
		}
		const from = i;
		while (i < src.length && src[i] !== sep && src[i] !== '\n' && src[i] !== '\r') i++;
		row.push(cell + src.slice(from, i));
		if (src[i] === sep) {
			i++;
			if (i === src.length) row.push('');
			continue;
		}
		if (src[i] === '\r' && src[i + 1] === '\n') i++;
		if (i >= src.length) break;
		i++;
		endRow();
	}
	if (row.length && !cut) endRow();
	const columns = rows.reduce((n, r) => Math.max(n, r.length), 0);
	const named = rows.length > 1 && rows[0].some((c) => c.trim() && numberIn(c) === null);
	return { head: named ? rows[0] : null, rows: named ? rows.slice(1) : rows, columns };
}

/** 1200, -3.5e4, $1,200.50 and 12% are numbers. */
export function numberIn(cell: string): number | null {
	const s = cell.trim();
	if (!/^[-+]?[$€£]?(\d{1,3}(,\d{3})+|\d+)?(\.\d*)?(e[-+]?\d+)?%?$/i.test(s) || !/\d/.test(s)) return null;
	const n = Number(s.replace(/[$€£,%]/g, ''));
	return Number.isNaN(n) ? null : n;
}

const words = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** A sorted copy: numbers by size, then words. Empty cells are last both ways. */
export function sortRows(rows: string[][], column: number, down: boolean): string[][] {
	const way = down ? -1 : 1;
	return rows
		.map((row) => {
			const cell = (row[column] ?? '').trim();
			return { row, cell, n: numberIn(cell) };
		})
		.sort((a, b) => {
			if (!a.cell || !b.cell) return Number(!a.cell) - Number(!b.cell);
			if (a.n !== null && b.n !== null) return way * (a.n - b.n);
			if (a.n !== null || b.n !== null) return way * (a.n !== null ? -1 : 1);
			return way * words.compare(a.cell, b.cell);
		})
		.map((x) => x.row);
}
