/** How long something takes, as one would say it. */
export function long(seconds: number): string {
	if (seconds < 50) return `about ${Math.max(1, seconds < 10 ? Math.round(seconds) : Math.round(seconds / 5) * 5)} s`;
	const minutes = Math.max(1, Math.round(seconds / 60));
	return minutes < 90 ? `about ${minutes} min` : `about ${Math.round(minutes / 30) / 2} hours`;
}
