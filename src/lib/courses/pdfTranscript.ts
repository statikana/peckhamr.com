import {
	extractAuditGeometryFromOperatorList,
	isDegreeAuditText,
	parseUmichDegreeAuditPages,
	parseUmichDegreeAuditText,
	type PdfPageLayoutData
} from './degreeAudit.ts';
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
 * Parses a UMich Unofficial Transcript (SSR_TSRPT_SC.pdf) or Degree Audit
 * Checklist Report (SAA_STD_DS.pdf / AuditChecklist_*.pdf) — PDF or plain text —
 * 100% locally in the browser. File bytes never leave the user's device.
 */
export async function parseTranscriptFile(
	file: File,
	knownCatalogCodes?: ReadonlySet<string>,
	activeProgramKey?: string | null
): Promise<ParsedTranscript> {
	const nameLower = file.name.toLowerCase();
	if (nameLower.endsWith('.txt') || file.type === 'text/plain') {
		const text = await file.text();
		const lines = text.split(/\r?\n/);
		if (isDegreeAuditText(text)) {
			return parseUmichDegreeAuditText(lines, knownCatalogCodes, activeProgramKey);
		}
		return parseUmichTranscriptLines(lines, knownCatalogCodes, activeProgramKey);
	}

	const pdfjs = await loadPdfJs();
	const bytes = new Uint8Array(await file.arrayBuffer());
	const loadingTask = pdfjs.getDocument({ data: bytes });
	const doc = await loadingTask.promise;

	try {
		const rawPages: Array<{
			pageNumber: number;
			width: number;
			height: number;
			items: PositionedTextItem[];
		}> = [];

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

			rawPages.push({
				pageNumber: pageNum,
				width: viewport.width,
				height: viewport.height,
				items
			});
		}

		const firstPageSample = (rawPages[0]?.items ?? []).map((i) => i.str).join(' ');
		if (isDegreeAuditText(firstPageSample)) {
			const layoutPages: PdfPageLayoutData[] = [];
			for (const rp of rawPages) {
				const page = await doc.getPage(rp.pageNumber);
				const ops = await page.getOperatorList();
				const { rowBoxes, icons } = extractAuditGeometryFromOperatorList(ops, pdfjs.OPS);
				layoutPages.push({
					...rp,
					rowBoxes,
					icons
				});
			}
			return parseUmichDegreeAuditPages(layoutPages, knownCatalogCodes, activeProgramKey);
		}

		const allLines: string[] = [];
		for (const rp of rawPages) {
			allLines.push(...extractTranscriptLines(rp.items, rp.width, rp.height));
		}
		return parseUmichTranscriptLines(allLines, knownCatalogCodes, activeProgramKey);
	} finally {
		await loadingTask.destroy();
	}
}
