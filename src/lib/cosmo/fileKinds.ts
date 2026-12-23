/** Separate from markdown.ts so pages can ask without loading the Markdown parser. */
export function isMarkdown(mime: string, name: string): boolean {
	return /^text\/(x-)?markdown\b/i.test(mime) || /\.(md|markdown|mdown)$/i.test(name);
}
