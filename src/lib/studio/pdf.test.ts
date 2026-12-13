import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPdfFromJpegPages } from './pdf.ts';

const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);

async function pdfText(blob: Blob): Promise<string> {
	return new TextDecoder('latin1').decode(await blob.arrayBuffer());
}

test('buildPdfFromJpegPages writes a valid xref that points at each object', async () => {
	const blob = buildPdfFromJpegPages(
		[
			{ jpegBytes: fakeJpeg, imgW: 400, imgH: 300 },
			{ jpegBytes: fakeJpeg, imgW: 300, imgH: 400 }
		],
		'fit'
	);
	assert.equal(blob.type, 'application/pdf');
	const txt = await pdfText(blob);
	assert.ok(txt.startsWith('%PDF-1.4'));
	assert.ok(txt.trimEnd().endsWith('%%EOF'));
	assert.match(txt, /\/Count 2 /);

	const startxref = Number(/startxref\n(\d+)\n/.exec(txt)![1]);
	assert.ok(txt.slice(startxref).startsWith('xref\n0 9\n'));
	const entries = txt.slice(startxref).split('\n').slice(3, 11);
	entries.forEach((line, i) => {
		const off = Number(line.slice(0, 10));
		assert.ok(txt.slice(off).startsWith(`${i + 1} 0 obj`), `object ${i + 1} offset`);
	});
});

test('fit layout sizes the page to the image; letter/a4 rotate for landscape and center it', async () => {
	const page = { jpegBytes: fakeJpeg, imgW: 800, imgH: 600 };
	assert.match(await pdfText(buildPdfFromJpegPages([page], 'fit')), /\/MediaBox \[ 0 0 600 450 \]/);
	const letter = await pdfText(buildPdfFromJpegPages([page], 'letter'));
	assert.match(letter, /\/MediaBox \[ 0 0 792 612 \]/);
	assert.match(letter, /\n756 0 0 567 18 22\.5 cm\n/);
	assert.match(await pdfText(buildPdfFromJpegPages([page], 'a4')), /\/MediaBox \[ 0 0 841.89 595.28 \]/);
});
