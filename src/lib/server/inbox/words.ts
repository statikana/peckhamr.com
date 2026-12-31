/**
 * The first telling words of a transcript, to name a recording after: "So, um, okay, I need to ask about
 * the readout noise in the..." is "Ask about the readout noise". Rules, no model: it has to work while the
 * GPU is busy, and the same recording always gets the same name.
 */
const WORDS = 8;
const LETTERS = 60;

/** Said before getting to the point. The second group only counts with a comma or full stop behind it: "No signal" isn't "no, signal". */
const LEAD_IN = [
	'so(?! (?:far|much|many|that))', 'u+h*m+', 'u+h+', 'e+r+m*', 'h+m+', 'm+h+m*', 'a+h+', 'oh+', 'ok(?:ay)?', 'al(?:l )?right', 'yeah', 'yep', 'hey', 'hi', 'hello', 'and', 'but', 'also', 'just', 'please', 'basically', 'actually', 'anyways?', 'the', 'an?',
	'let’s see', 'let me (?:see|think)', 'you know', 'i mean', 'i guess', 'i think', '(?:quick |voice )?(?:note|memo|reminder)(?: to self)?(?=[,.:]| to )',
	'(?:i|we)(?:’ve)? (?:really |also |still |just )*(?:need|have|want|wanted|got|ought) to', '(?:i|we) (?:really |also |still |just )*(?:should|must|gotta)', '(?:i|we)’d like to', '(?:i’m|we’re) (?:going to|gonna)(?: talk about)?', 'let’s talk about',
	'i was (?:just )?thinking(?: about| that)?', 'i have an?', '(?:can|could) you', '(?:remind me|remember|don’t forget)(?: to)?', 'to(?= )', 'this is'
];
const WITH_A_PAUSE = ['no', 'yes', 'well', 'right', 'now', 'then', 'like', 'first', 'today', 'sorry', 'look', 'listen'];
const LEAD = new RegExp(`^(?:(?:${LEAD_IN.join('|')})(?![\\p{L}\\p{N}’])[\\s,.;:!?…–-]*|(?:${WITH_A_PAUSE.join('|')})\\s*[,.;:!?…–-]+\\s*)`, 'iu');

/** They hold a sentence together and say nothing alone. */
const LITTLE = new Set(
	`a an the and or but if of in on at to for from with by as is are was were be been being am it its it’s this that these those i i’m you he she we we’re they me my your our his her their them us there there’s here what when where who how why which not no yes do does did
	have has had will would can could should must may might just so very really also then than too much many more most some any all one two three thing things stuff something anything test testing check hello thanks thank going gonna get got`.split(/\s+/)
);
/** A sentence that goes on too long ends before one of these. */
const TURNS = new Set('in on at for with because when while if that which who where and or but so since until before after from by as'.split(' '));

/** What Whisper hears in silence. */
const HEARD_IN_SILENCE = /^(?:you|bye(?: bye)?|thanks?(?: you)?(?: (?:so|very) much)?(?: for (?:watching|listening))?|please subscribe.*|see you (?:next time|later)|subtitles by.*|music)$/;

const plain = (word: string) => word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const telling = (words: string[]) => words.filter((w) => plain(w).length > 1 && !LITTLE.has(plain(w))).length;

export function tellingWords(transcript: string): string {
	const sentences = transcript
		.slice(0, 2000)
		.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫]/g, ' ') // [BLANK_AUDIO], (birds chirping)
		.replace(/['ʼ‘]/g, '’')
		.replace(/\b(Dr|Mr|Mrs|Ms|Prof|St|vs|Fig|Eq)\.(?=\s)/g, '$1')
		.split(/(?<=[.?!…])\s+|\n+/);
	let second = '';
	for (const sentence of sentences) {
		let s = sentence.trim();
		if (HEARD_IN_SILENCE.test(s.toLowerCase().replace(/[^\p{L}\s]/gu, '').trim())) continue;
		for (let before = ''; before !== s; ) [before, s] = [s, s.replace(LEAD, '')];
		let words = s.split(/\s+/).filter((w) => plain(w));
		if (words.length > WORDS) {
			let end = WORDS;
			while (end > 2 && !(TURNS.has(plain(words[end])) && telling(words.slice(0, end)) > 1)) end--;
			words = words.slice(0, end > 2 ? end : WORDS);
		}
		while (words.length && (LITTLE.has(plain(words.at(-1)!)) || words.join(' ').length > LETTERS)) words.pop();
		const name = asName(words.join(' '));
		if (telling(words) > 1) return name;
		// One word is better than none, but a whole thought may follow.
		if (telling(words)) second ||= name;
	}
	return second;
}

/** Without what Windows, macOS or a path can't have in a name. */
function asName(s: string): string {
	const clean = s
		.replace(/(\d):(?=\d)/g, '$1.')
		.replace(/[\\/:*?"<>|“”\x00-\x1f]+/g, ' ')
		.replace(/\s+/g, ' ')
		.replace(/^[\s.,;!…–-]+|[\s.,;!…–-]+$/g, '');
	return clean && clean[0].toLocaleUpperCase('en') + clean.slice(1);
}
