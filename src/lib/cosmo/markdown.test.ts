import test from 'node:test';
import assert from 'node:assert/strict';
import { isMarkdown } from './fileKinds.ts';
import { OWN_NAME, SANITIZE, SANITIZE_NOTES, renderMarkdown } from './markdown.ts';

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
	assert.ok(renderMarkdown('so $\\langle x \\vert $ and $5 or $ 6').includes('<span class="md-math">\\langle x \\vert</span> and $5 or $ 6'));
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

const LINKS = {
	link: (t: string) => (t.startsWith('Known') ? `#notes=${t}` : null),
	image: (t: string) => (t.endsWith('.png') ? `/notes/api?action=asset&path=${t}` : null)
};

test('callouts, folded or not, with Markdown and math inside', () => {
	const open = renderMarkdown('> [!note] On **signs**\n> $x < 1$\n> - a');
	assert.match(open, /<div class="md-callout md-call-note"><p class="md-callout-title">On <strong>signs<\/strong><\/p>/);
	assert.ok(open.includes('<span class="md-math">x &lt; 1</span>') && open.includes('<li>a'));
	assert.match(renderMarkdown('> [!quote]- Full Lecture Transcript\n> [00:00] hi'), /<details class="md-callout md-call-quote"><summary>Full Lecture Transcript<\/summary><p>\[00:00\] hi/);
	assert.match(renderMarkdown('> [!tip]\n> x'), /Tip/);
	assert.match(renderMarkdown('> just a quote'), /<blockquote>/);
	assert.match(renderMarkdown('a ==key *idea*== b == c'), /a <mark>key <em>idea<\/em><\/mark> b == c/);
});

test('an answer cites its sources', () => {
	const cite = (n: number) => (n < 3 ? `#notes=${n}` : null);
	assert.equal(renderMarkdown('a [1][2].', { ...LINKS, cite }).split('md-cite').length, 3);
	const html = renderMarkdown('They bunch [1, 2]. So $a[1]$, `b[1]`, [1](https://x.y) and [9].', { ...LINKS, cite });
	assert.ok(html.includes('<sup class="md-cite"><a href="#notes=1">1</a>, <a href="#notes=2">2</a></sup>'));
	assert.ok(html.includes('a[1]</span>') && html.includes('<code>b[1]</code>') && html.includes('and [9].'));
	assert.ok(renderMarkdown('x [1]', LINKS).includes('x [1]'));
});

test('links between notes and embeds, only with a resolver', () => {
	const md = (s: string) => renderMarkdown(s, LINKS).trim();
	assert.equal(md('[[Known note|see here]]'), '<p><a href="#notes=Known note">see here</a></p>');
	assert.equal(md('[[career/Secret]]'), '<p><span class="md-gone">Secret</span></p>');
	assert.equal(md('![[assets/a.png|650]]'), '<p><img src="/notes/api?action=asset&amp;path=assets/a.png" alt="" width="650"></p>');
	assert.match(md('| a |\n|---|\n| [[Known x\\|words]] |'), /<a href="#notes=Known x">words<\/a>/);
	assert.match(md('[t](Known%20b.md)'), /href="#notes=Known b.md"/);
	assert.match(md('![[All.base]]'), /open it in Obsidian/);
	assert.ok(renderMarkdown('[[Known]]').includes('[[Known]]'), 'plain files keep it as text');
	for (const u of ['javascript:x', '/api/auth?action=logout', '/notes/api?action=uploads', '//evil.com']) assert.ok(!SANITIZE_NOTES.ALLOWED_URI_REGEXP.test(u), u);
	assert.ok(SANITIZE_NOTES.ALLOWED_URI_REGEXP.test('/notes/api?action=asset&path=x'));
	assert.ok(!md('---\na: b\n---\n# Hi').includes('Properties'), 'a note shows its title, not its settings');
});
