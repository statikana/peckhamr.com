/** Colors for code (CodeView.svelte). Each language is a file of its own, loaded when one is opened. */
import hljs from 'highlight.js/lib/core';
import type { LanguageFn } from 'highlight.js';

const LANGUAGES: Record<string, () => Promise<{ default: LanguageFn }>> = {
	bash: () => import('highlight.js/lib/languages/bash'),
	c: () => import('highlight.js/lib/languages/c'),
	cmake: () => import('highlight.js/lib/languages/cmake'),
	cpp: () => import('highlight.js/lib/languages/cpp'),
	csharp: () => import('highlight.js/lib/languages/csharp'),
	css: () => import('highlight.js/lib/languages/css'),
	diff: () => import('highlight.js/lib/languages/diff'),
	dockerfile: () => import('highlight.js/lib/languages/dockerfile'),
	dos: () => import('highlight.js/lib/languages/dos'),
	glsl: () => import('highlight.js/lib/languages/glsl'),
	go: () => import('highlight.js/lib/languages/go'),
	gradle: () => import('highlight.js/lib/languages/gradle'),
	ini: () => import('highlight.js/lib/languages/ini'),
	java: () => import('highlight.js/lib/languages/java'),
	javascript: () => import('highlight.js/lib/languages/javascript'),
	json: () => import('highlight.js/lib/languages/json'),
	julia: () => import('highlight.js/lib/languages/julia'),
	kotlin: () => import('highlight.js/lib/languages/kotlin'),
	latex: () => import('highlight.js/lib/languages/latex'),
	lua: () => import('highlight.js/lib/languages/lua'),
	makefile: () => import('highlight.js/lib/languages/makefile'),
	nix: () => import('highlight.js/lib/languages/nix'),
	perl: () => import('highlight.js/lib/languages/perl'),
	php: () => import('highlight.js/lib/languages/php'),
	powershell: () => import('highlight.js/lib/languages/powershell'),
	python: () => import('highlight.js/lib/languages/python'),
	r: () => import('highlight.js/lib/languages/r'),
	ruby: () => import('highlight.js/lib/languages/ruby'),
	rust: () => import('highlight.js/lib/languages/rust'),
	scss: () => import('highlight.js/lib/languages/scss'),
	sql: () => import('highlight.js/lib/languages/sql'),
	swift: () => import('highlight.js/lib/languages/swift'),
	typescript: () => import('highlight.js/lib/languages/typescript'),
	xml: () => import('highlight.js/lib/languages/xml'),
	yaml: () => import('highlight.js/lib/languages/yaml')
};
/** What a page has inside it. */
const INSIDE: Record<string, string[]> = { xml: ['javascript', 'typescript', 'css', 'scss'], php: ['xml'] };

/** The code as HTML: spans with hljs- classes around escaped text. Sanitize before inserting all the same. */
export async function highlight(code: string, language: string): Promise<string> {
	await Promise.all(
		[language, ...(INSIDE[language] ?? [])].map(async (l) => {
			const { default: grammar } = await LANGUAGES[l]();
			if (!hljs.getLanguage(l)) hljs.registerLanguage(l, grammar);
		})
	);
	return hljs.highlight(code, { language, ignoreIllegals: true }).value;
}
