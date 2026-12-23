import test from 'node:test';
import assert from 'node:assert/strict';
import { isMarkdown } from './fileKinds.ts';
import { OWN_NAME, SANITIZE, renderMarkdown } from './markdown.ts';

test('isMarkdown goes by type or extension', () => {
	assert.ok(isMarkdown('text/markdown', 'x'));
	assert.ok(isMarkdown('text/markdown; charset=utf-8', 'x'));
	assert.ok(isMarkdown('application/octet-stream', 'Plan.MD'));
	assert.ok(!isMarkdown('text/plain', 'notes.txt'));
});

test('task lists, including the [~] and [!] markers', () => {
	const html = renderMarkdown('- [x] done\n- [ ] todo\n- [~] doing\n- [!] needs Ryan\n- plain [!] text');
	for (const c of ['md-done', 'md-todo', 'md-doing', 'md-flag']) assert.equal(html.split(`md-box ${c}`).length - 1, 1, c);
	assert.equal(html.split('<li class="md-task">').length - 1, 4);
	assert.ok(html.includes('<li>plain [!] text'));
	assert.ok(!html.includes('<input'));
});

test('nested lists and tables', () => {
	const html = renderMarkdown('- a\n  - b\n\n| x | y |\n|---|--:|\n| 1 | **2** |');
	assert.match(html, /<li>a\s*<ul>\s*<li>b/);
	assert.ok(html.includes('<td align="right"><strong>2</strong></td>'));
});

test('math is kept as text for KaTeX; prices and code are left alone', () => {
	const html = renderMarkdown('Energy $E = mc^2$ costs $5 and $10.\n\n$$\na < b\n$$\n\n`$x$`');
	assert.ok(html.includes('<span class="md-math">E = mc^2</span>'));
	assert.ok(html.includes('costs $5 and $10.'));
	assert.ok(html.includes('<div class="md-math md-display">a &lt; b</div>'));
	assert.ok(html.includes('<code>$x$</code>'));
});

test('heading anchors match in-page links, and repeats stay unique', () => {
	const html = renderMarkdown('[go](#gpu-jobs)\n\n## GPU jobs\n\n## GPU jobs');
	assert.ok(html.includes('href="#md-gpu-jobs"'));
	assert.ok(html.includes('id="md-gpu-jobs"') && html.includes('id="md-gpu-jobs-1"'));
});

test('front matter becomes a properties block', () => {
	const html = renderMarkdown('---\ntitle: <b>x</b>\n---\n# Hi');
	assert.ok(html.includes('title: &lt;b&gt;x&lt;/b&gt;'));
	assert.ok(html.includes('<h1 id="md-hi">Hi</h1>'));
});

test('the sanitizer allows no scripts, forms, frames, inline CSS or odd URLs', () => {
	for (const t of ['script', 'style', 'iframe', 'form', 'input', 'button', 'svg', 'object']) assert.ok(!SANITIZE.ALLOWED_TAGS.includes(t), t);
	assert.ok(!SANITIZE.ALLOWED_ATTR.some((a) => a === 'style' || a.startsWith('on')));
	for (const u of ['javascript:alert(1)', 'data:text/html,x', '/api/auth?action=logout']) assert.ok(!SANITIZE.ALLOWED_URI_REGEXP.test(u), u);
	assert.ok(OWN_NAME.test('md-box md-done') && OWN_NAME.test('language-ts'));
	assert.ok(!OWN_NAME.test('modal-bg') && !OWN_NAME.test('md-box modal-bg'));
});
