/** The formats a picture can be saved in, and what's to know about each. */
export const FORMATS = {
	jpg: { name: 'JPEG', mime: 'image/jpeg', lossy: true, clear: false },
	png: { name: 'PNG', mime: 'image/png', lossy: false, clear: true },
	webp: { name: 'WebP', mime: 'image/webp', lossy: true, clear: true },
	avif: { name: 'AVIF', mime: 'image/avif', lossy: true, clear: true },
	pdf: { name: 'PDF', mime: 'application/pdf', lossy: true, clear: false },
	ico: { name: 'ICO', mime: 'image/x-icon', lossy: false, clear: true },
	bmp: { name: 'BMP', mime: 'image/bmp', lossy: false, clear: false },
	tiff: { name: 'TIFF', mime: 'image/tiff', lossy: false, clear: false }
} as const;
export type Format = keyof typeof FORMATS;

/** How a picture is saved: what a Convert is set to. */
export interface SaveAs {
	to: Format;
	/** 1 to 100. For what's lossy. */
	quality: number;
	/** At most this many bytes, whatever quality that takes. 0: the quality counts. */
	most: number;
	/** What's put under see-through parts where the format has none. */
	fill: string;
	/** For a PDF. */
	page: 'fit' | 'letter' | 'a4';
}
export const saveAs = (to: Format, more: Partial<SaveAs> = {}): SaveAs => ({ to, quality: 90, most: 0, fill: '#ffffff', page: 'fit', ...more });
