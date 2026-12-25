import type { CourseOverview } from '../server/notes/overview';

/** Days from today to a day like 2026-10-14. */
export function soon(day: string, now = Date.now()): number {
	const today = new Date(now);
	return Math.round((Date.parse(`${day}T12:00`) - new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12).getTime()) / 86_400_000);
}

/** "Wed, Oct 14 at 1:00 PM, in 4 days" */
export function whenIs(d: { day: string; time: string }, now = Date.now()): string {
	const at = new Date(`${d.day}T${d.time || '12:00'}`);
	const day = at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
	const n = soon(d.day, now);
	return `${day}${d.time ? ` at ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}, ${n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`}`;
}

/** What's open in a course, on one line: "Midterm Oct 14 · 2 recordings without notes". '' when nothing is. */
export function openLine(o: CourseOverview | undefined, now = Date.now()): string {
	if (!o) return '';
	const [exam] = o.next;
	const todo = o.without.filter((r) => !r.waiting).length;
	const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
	return [
		exam && soon(exam.day, now) <= 21 && `${exam.title} ${new Date(`${exam.day}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`,
		todo && `${some(todo, 'recording')} without notes`,
		o.photos && `${some(o.photos, 'photo')} waiting`
	]
		.filter(Boolean)
		.join(' · ');
}
