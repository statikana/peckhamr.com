/**
 * The part of examTalk.ts that needs no model: where in a lecture an exam is talked about, whether a remark
 * the model found there really was said, and which exam it's about.
 */
import type { Cue } from '../../cosmo/transcript.ts';
import type { CourseDate } from './dates.ts';

export interface Line {
	/** Seconds from the start. */
	at: number;
	text: string;
}
/** What a remark is about, in the order they're shown. */
export const ABOUT = ['on', 'off', 'form', 'bring', 'study', 'when'] as const;
export type About = (typeof ABOUT)[number];
export interface Mention extends Line {
	about: About;
	/** The exam it names, like "midterm 2". '' for the next one. */
	exam: string;
}

/** A transcript's lines are a few words each. These are long enough to say something. */
export function linesOf(cues: Cue[]): Line[] {
	const out: Line[] = [];
	for (const [at, words] of cues) {
		const text = words.replace(/’/g, "'").replace(/\s+/g, ' ').trim();
		const last = out.at(-1);
		if (last && last.text.split(' ').length < 8 && at - last.at < 15) last.text += ` ${text}`;
		else if (text) out.push({ at, text });
	}
	return out;
}

/**
 * Words that mean a test for a grade. "Final" and "test" are everywhere in a lecture (the final answer, the
 * test statistic), so they only count next to words that go with an exam. "Mid turn" is a transcriber's.
 */
const TALK = new RegExp(
	[
		'exams?',
		'mid[- ]?(?:terms?|turns?)',
		'quiz(?:z|zes)?',
		"(?:the|your|our|this|a|cumulative) final(?= (?:is|isn't|will|won't|was|has|covers?|on|in|at|for|you|we|week|counts?|gonna|starts?|takes?)\\b|[.,;:?!]| ?$)",
		'(?:on|for|before|until|like) (?:the|your|our|this) final(?! (?:answers?|results?|states?|steps?|examples?|values?|forms?|versions?|products?|parts?|lines?|points?|time|thing|one|velocity|energy|position|condition|and|two|three))',
		'finals',
		"(?:on|for|before|next|first|second|third|in-class|practice|take-home|make-?up) (?:the |your |our |this |a )?tests?(?! (?:statistics?|hypothes\\w+|whether|if|of|cases?|functions?|sets?|data|points?|charges?|values?|levels?|for|we|the|mass|particle|errors?|rejects?|scores?))",
		'tests? (?:one|two|three|[123])',
		"(?:will|won't|not|might|may|could|gonna|going to|should|shouldn't) be on (?:it|there|that|this)",
		'(?:che[ae]t|crib|formula)[- ]?she?[ea]ts?',
		'(?:note|index)[- ]?cards?',
		'study guides?',
		'review sessions?',
		'practice (?:problems?|questions?)',
		'(?:open|closed)[- ](?:book|notes?)',
		'fair game'
	]
		.map((w) => `\\b${w}(?!\\w)`)
		.join('|'),
	'gi'
);
const BEFORE_S = 75;
const AFTER_S = 100;
/** Longer talk goes to the model in parts. */
const MOST_S = 480;

/** The parts of a lecture where an exam may be talked about, with what's around them. */
export function stretches(lines: Line[]): Line[][] {
	const starts: number[] = [];
	let text = '';
	for (const l of lines) {
		starts.push(text.length);
		text += `${l.text} `;
	}
	const parts: Array<[number, number]> = [];
	let i = 0;
	for (const hit of text.matchAll(TALK)) {
		while (i + 1 < lines.length && starts[i + 1] <= hit.index) i++;
		const { at } = lines[i];
		const last = parts.at(-1);
		if (last && at - BEFORE_S <= last[1]) last[1] = at + AFTER_S;
		else parts.push([at - BEFORE_S, at + AFTER_S]);
	}
	const out: Line[][] = [];
	for (const [from, to] of parts) for (let at = from; at < to; at += MOST_S) out.push(lines.filter((l) => l.at >= at && l.at < Math.min(at + MOST_S, to)));
	return out.filter((p) => p.length);
}

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = '. . twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const NTH = 'zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth'.split(' ');

/** The numbers in a text, in digits or words. `loose`: also what they could mean, for where a number is looked for. */
export function numbersIn(text: string, loose = false): Set<number> {
	const out = new Set<number>();
	let run: number[] = [];
	const close = () => {
		// "a hundred and twenty", "twenty five", and "one thirty" for a time
		let n = 0;
		for (const x of run) {
			if (x === 100) n = (n || 1) * 100;
			else if (n && (n % 100 === 0 || (n % 10 === 0 && n % 100 >= 20 && x < 10))) n += x;
			else {
				if (n) out.add(n);
				n = x;
			}
		}
		if (run.length) out.add(n);
		if (loose) for (const x of run) out.add(x);
		run = [];
	};
	for (const w of text.toLowerCase().match(/\d+(?:\.\d+)?|[a-z]+/g) ?? []) {
		const tens = TENS.indexOf(w.replace(/tieth$/, 'ty'));
		const n = w === 'hundred' ? 100 : tens > 1 ? tens * 10 : Math.max(ONES.indexOf(w), NTH.indexOf(w));
		if (n >= 0) run.push(n);
		else if (w !== 'and' || !run.includes(100)) close();
		if (/^\d/.test(w)) out.add(Number(w));
		if (loose && /^(?:an?|single)$/.test(w)) out.add(1);
		if (loose && /^(?:both|couple|double|pair)$/.test(w)) out.add(2);
	}
	close();
	return out;
}

/** Words that say nothing by themselves, or that a plain sentence about an exam gets anyway. */
const PLAIN = new Set(
	'the and for you your are was will with that this these those there they them can not but all any some from have has had his her its our out into about what when where which who how than then also only just very more most each every per one two must should would could may might need needs needed able allowed permitted student students lecturer professor exam exams midterm midterms final finals quiz quizzes test tests cover covers covered covering include includes included including contain contains consist consists material topic topics question questions know take takes place held long lasts last use used using required asked appear appears expect written brought choose being been does don isn won doesn aren didn'.split(' ')
);
const stem = (w: string) => w.replace(/'s$/, '').slice(0, 5);
const wordsOf = (text: string) => (text.toLowerCase().replace(/’/g, "'").match(/\p{L}[\p{L}']+/gu) ?? []).filter((w) => w.length > 2);
const telling = (text: string) => new Set(wordsOf(text).filter((w) => !PLAIN.has(w.split("'")[0])).map(stem));

/** Two sentences that say the same: most of the shorter one is in the other, and the numbers are the same. */
export function alike(a: string, b: string): boolean {
	const [x, y] = [telling(a), telling(b)];
	const [n, m] = [numbersIn(a), numbersIn(b)];
	if (n.size !== m.size || [...n].some((v) => !m.has(v))) return false;
	const both = [...x].filter((w) => y.has(w)).length;
	return both >= 0.75 * Math.min(x.size, y.size) && both >= 0.5 * Math.max(x.size, y.size);
}

const NO = /n't\b|\b(?:not|no|never|nothing|none|skip|except|without|out|ignore|forget|neither|nor)\b/i;
const NOT_ON = /\b(?:not|never)(?: going to)? (?:be )?on\b|\bwon't be\b|\bisn't on\b/i;
/** Not about an exam that's still to come. */
const NOT_THIS = /\b(?:last|previous|other) (?:year|semester|term|fall|spring)s?\b|\byears ago\b|^see you\b|^the (?:lecturer|professor)\b/i;
/** A sentence about this has one of these. Without, it's a bit of the lecture itself. What's on it can be anything. */
const TELLS: Partial<Record<About, RegExp>> = {
	form: /\d|\b(?:cumulative|comprehensive|questions?|problems?|essays?|choice|minutes?|hours?|long|length|short|format|points?|parts?|prompts?|open|closed|proofs?|written|oral|online|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/i,
	bring: /\b(?:bring|allow(?:ed)?|use|calculator|cards?|sheets?|notes?|books?|phone|laptop|pens?|pencils?)\b/i,
	study: /\b(?:study|practi[cs]e|review|read|know|guide|homework|problems?|learn|memori[sz]e|prepare|go over|look|old exam|office|understand)\b/i,
	when: /\d|day\b|week|tomorrow|tonight|today|room|hall|noon|morning|evening|o'clock|class|january|february|march|april|may|june|july|august|september|october|november|december/i
};
/** The words the model uses for ABOUT. */
export const ABOUT_WORDS = ['on it', 'not on it', 'form', 'bring', 'study', 'when'];

/** The model's answer about one stretch, down to what was really said there. */
export function checkMentions(answer: unknown, lines: Line[]): Mention[] {
	const list = (answer as { remarks?: unknown[] } | null)?.remarks;
	const out: Mention[] = [];
	const all = lines.map((l) => l.text).join(' ');
	for (const x of Array.isArray(list) ? (list as Array<Record<string, unknown> | null>) : []) {
		const line = lines[Number(x?.line) - 1];
		const about = ABOUT[ABOUT_WORDS.indexOf(String(x?.about))];
		const text = String(x?.said ?? '').replace(/’/g, "'").replace(/\s+/g, ' ').trim();
		if (!line || !about || text.split(' ').length < 3 || text.length > 240 || NOT_THIS.test(text)) continue;
		const near = lines.filter((l) => l.at >= line.at - 25 && l.at <= line.at + 60).map((l) => l.text).join(' ');
		const [there, numbers] = [new Set(wordsOf(near).map(stem)), numbersIn(near, true)];
		const words = [...telling(text)];
		const said = numbersIn(text);
		if (about === 'on' || about === 'off' ? !words.length : !TELLS[about]!.test(text)) continue;
		if ([...said].some((n) => !numbers.has(n))) continue;
		// A name is right or it's made up. Of the other words, a plain sentence may have some of its own.
		const names = [...telling((text.match(/(?<=[^.?!] )\p{Lu}[\p{L}']+/gu) ?? []).join(' '))];
		if (names.some((w) => !there.has(w)) || words.filter((w) => there.has(w)).length < 0.6 * words.length) continue;
		// Studying the wrong thing is the worst this could do: both the sentence and the lecturer have to say no.
		if (about === 'off' && !(NO.test(near) && NO.test(text))) continue;
		if (about === 'on' && NOT_ON.test(text)) continue;
		if (out.some((m) => alike(m.text, text))) continue;
		const exam = String(x?.exam ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
		const [kind, n] = [examKind(exam), examNumber(exam)];
		const named = kind && (kind === 'exam' || new RegExp(kind.slice(0, 3), 'i').test(all)) && (!n || numbersIn(all, true).has(n));
		out.push({ at: Math.floor(line.at), text: `${text[0].toUpperCase()}${text.slice(1).replace(/'/g, '’').replace(/[,;.!?]?$/, '.')}`, about, exam: named && exam.length < 40 ? exam : '' });
	}
	return out;
}

const examKind = (name: string) => (/final/i.test(name) ? 'final' : /mid/i.test(name) ? 'midterm' : /quiz/i.test(name) ? 'quiz' : /exam|test/i.test(name) ? 'exam' : '');
/** "Midterm II", "exam 2", "the second quiz": 2. 0 when it has no number. */
function examNumber(name: string): number {
	const roman = /\b(?:exam|midterm|quiz|test) (i{1,3}|iv)\b/i.exec(name)?.[1].toLowerCase();
	return roman ? (roman === 'iv' ? 4 : roman.length) : ([...numbersIn(/(?:exam|mid-?term|quiz|test) *#? *([\da-z]+)/i.exec(name)?.[1] ?? '')][0] ?? [...numbersIn(/(\S+) +(?:exam|mid-?term|quiz|test)/i.exec(name)?.[1] ?? '')][0] ?? 0);
}

const TERM_DAYS = 130;

/**
 * The exam a remark is about: the one it names, or else the next one after the lecture. Null when the
 * dates don't say. `day`: the lecture's, '' if that isn't known. `dates`: the course's, in order.
 */
export function whichExam<T extends CourseDate>({ day, exam }: { day: string; exam: string }, dates: T[]): T | null {
	const isFinal = (d: T) => /final/i.test(d.title);
	const tests = dates.filter((d) => d.kind === 'exam' || d.kind === 'quiz' || isFinal(d));
	const [kind, n] = [examKind(exam), examNumber(exam)];
	const after = day ? tests.filter((d) => d.day > day && Date.parse(d.day) - Date.parse(day) < TERM_DAYS * 86_400_000) : [];
	if (kind === 'final') return (day ? after : tests).find(isFinal) ?? null;
	const same = (d: T) => (kind === 'quiz' ? d.kind === 'quiz' : d.kind === 'exam' && !isFinal(d));
	if (n) {
		const those = tests.filter(same);
		return those.find((d) => examNumber(d.title) === n) ?? (those.some((d) => examNumber(d.title)) ? null : (those[n - 1] ?? null));
	}
	if (kind === 'quiz' || kind === 'midterm') return after.find(same) ?? null;
	return after.find((d) => d.kind === 'exam') ?? after[0] ?? null;
}
