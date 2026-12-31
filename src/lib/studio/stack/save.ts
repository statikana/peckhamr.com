/** Hands a file to the person: where downloads go. */
export function download(blob: Blob, name: string) {
	const url = URL.createObjectURL(blob);
	Object.assign(document.createElement('a'), { href: url, download: name }).click();
	// The browser may still be reading it.
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
