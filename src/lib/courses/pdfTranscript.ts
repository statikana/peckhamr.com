import {
	extractTranscriptLines,
	parseUmichTranscriptLines,
	type ParsedTranscript,
	type PositionedTextItem
} from './transcript.ts';

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

async function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
	if (!pdfjsPromise) {
		pdfjsPromise = Promise.all([
			import('pdfjs-dist'),
			import('pdfjs-dist/build/pdf.worker.min.mjs?url')
		]).then(([pdfjs, workerModule]) => {
			pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
			return pdfjs;
		});
	}
	return pdfjsPromise;
}

/**
 * Parses a UMich unofficial transcript PDF (e.g. SSR_TSRPT_SC.pdf) or plain-text
 * file 100% locally in the browser — file bytes never leave the user's device.
 */
export async function parseTranscriptFile(
	file: File,
	knownCatalogCodes?: ReadonlySet<string>,
	activeProgramKey?: string | null
): Promise<ParsedTranscript> {
	const nameLower = file.name.toLowerCase();
	if (nameLower.endsWith('.txt') || file.type === 'text/plain') {
		const text = await file.text();
		return parseUmichTranscriptLines(text.split(/\r?\n/), knownCatalogCodes, activeProgramKey);
	}

	const pdfjs = await loadPdfJs();
	const bytes = new Uint8Array(await file.arrayBuffer());
	const loadingTask = pdfjs.getDocument({ data: bytes });
	const doc = await loadingTask.promise;

	const allLines: string[] = [];
	try {
		for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
			const page = await doc.getPage(pageNum);
			const viewport = page.getViewport({ scale: 1.0 });
			const content = await page.getTextContent();
			const items: PositionedTextItem[] = [];

			for (const rawItem of content.items) {
				if (!('str' in rawItem) || !rawItem.str) continue;
				items.push({
					str: rawItem.str,
					x: rawItem.transform[4],
					y: rawItem.transform[5]
				});
			}

			allLines.push(...extractTranscriptLines(items, viewport.width, viewport.height));
		}
	} finally {
		await loadingTask.destroy();
	}

	return parseUmichTranscriptLines(allLines, knownCatalogCodes, activeProgramKey);
}
