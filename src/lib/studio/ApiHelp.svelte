<script lang="ts">
	import { page } from '$app/state';
	const send = (file: string, query: string) => `curl -T ${file} -H "Content-Type: application/octet-stream" -H "Authorization: Bearer pk_…" "${page.url.origin}/studio/api?${query}"`;
	const EXAMPLES = [
		send('clip.mov', 'op=convert&name=clip.mov&format=mp4'),
		send('lecture.m4a', 'op=transcribe&name=lecture.m4a&save=1'),
		send('scan.jpg', 'op=ocr&name=scan.jpg'),
		send('paper.zip', 'op=tex&name=paper.zip&main=paper.tex')
	].join('\n');
</script>

<details>
	<summary>Use Studio from a script or AI agent</summary>
	<p>
		Send a file to <code>/studio/api</code> with an API token from Cosmo (Account, then API tokens). Everything runs on the rig. Up to 100 MB per
		request, or any size for a file that's already in Cosmo: <code>&file=&lt;its id&gt;</code> instead of a body.
	</p>
	<pre><code>{EXAMPLES}</code></pre>
	<p>
		Each returns a <code>status_url</code>; poll it until <code>status</code> is <code>converted</code>. Text from transcribe and OCR is in
		<code>job.text</code>, the converted file at <code>job.download_url</code>. <code>DELETE</code> cancels. <code>&save=1</code> also puts the result in
		Cosmo (<code>&folder_id=</code> to pick a folder). Studio settings go in <code>&options=</code> as URL-encoded JSON. Links with the Studio permission
		work the same way with <code>?key=</code> instead of a token.
	</p>
</details>

<style>
	details { margin-top: 0.6rem; color: var(--mp-text-muted); font-size: 0.8rem; line-height: 1.5; }
	summary { color: var(--mp-text); cursor: pointer; }
	p { margin: 0.45rem 0; }
	code { font-family: var(--mono-font); font-size: 0.74rem; word-break: break-all; }
	pre { margin: 0.4rem 0; padding: 0.55rem 0.65rem; border: 1px solid var(--mp-border); border-radius: var(--r-sm); background: var(--mp-bg); white-space: pre-wrap; word-break: break-all; }
</style>
