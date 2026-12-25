/** Numbers the way the status pages show them. */
export function bytes(n: number): string {
	if (!n) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	const i = Math.min(units.length - 1, Math.floor(Math.log(Math.abs(n)) / Math.log(1024)));
	return `${(n / 1024 ** i).toFixed(i >= 3 ? 1 : 0)} ${units[i]}`;
}
export function ago(ts: number, now: number): string {
	if (!ts) return 'never';
	const sec = Math.max(0, Math.round((now - ts) / 1000));
	if (sec < 60) return `${sec}s ago`;
	if (sec < 3600) return `${Math.round(sec / 60)}m ago`;
	if (sec < 86400) return `${Math.round(sec / 3600)}h ago`;
	return `${Math.round(sec / 86400)}d ago`;
}
/** Days as people say them: "in 12 days", "in 5 months", "in 3 years". */
export function inTime(days: number): string {
	if (days < 60) return `in ${Math.max(0, Math.round(days))} days`;
	if (days < 730) return `in ${Math.round(days / 30.4)} months`;
	return `in ${Math.round(days / 365)} years`;
}
/** How long something takes, as people say it: "under a minute", "about 12 min", "about 2 h 40 min". */
export function takes(seconds: number): string {
	const min = Math.round(seconds / 60);
	if (min < 1) return 'under a minute';
	if (min < 60) return `about ${min} min`;
	return `about ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}
export const pct = (a: number, b: number) => (b > 0 ? Math.min(100, (a / b) * 100) : 0);

/** What the rig's jobs are called on the status pages. */
export const JOBS: Record<string, string> = { tex: 'TeX to PDF', transcribe: 'Transcript', lecture_notes: 'Lecture notes', note_photo: 'Photo to note', ocr: 'Its text', convert: 'Convert', read_pages: 'Reading for Ask' };
