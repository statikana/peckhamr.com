/** Plain logic behind the lobby and deck screens. */
import { resolveObjectFaces } from '../runtime/faces.ts';
import { DEFAULT_LOBBY_RULES, type DeckCardEntry, type LobbyRulesConfig, type MagicDeck, type MagicLobby, type ScryfallCard } from '../types.ts';

export interface RuleOption {
	value: string;
	label: string;
}
export interface RuleRow {
	key: keyof LobbyRulesConfig;
	label: string;
	options: RuleOption[];
	/** Short form for the summary, shown when the rule isn't the standard one. */
	chip: (value: string) => string;
}

const nums = (pairs: Array<[number, string]>): RuleOption[] => pairs.map(([value, label]) => ({ value: String(value), label }));

/** Standard value first in every list. */
export const RULE_ROWS: RuleRow[] = [
	{
		key: 'maxPlayers',
		label: 'Seats',
		options: nums([[4, '4 players'], [3, '3 players'], [2, '2 players']]),
		chip: (v) => `${v} seats`
	},
	{
		key: 'startingLife',
		label: 'Starting life',
		options: nums([[40, '40'], [20, '20'], [30, '30'], [50, '50'], [60, '60']]),
		chip: (v) => `${v} life`
	},
	{
		key: 'mulliganRule',
		label: 'Mulligans',
		options: [
			{ value: 'london_1free', label: 'First one free' },
			{ value: 'friendly_unlimited', label: 'All free' },
			{ value: 'strict_london', label: 'None free' }
		],
		chip: (v) => (v === 'friendly_unlimited' || v === 'free_all' ? 'Free mulligans' : 'No free mulligan')
	},
	{
		key: 'turnTimerSeconds',
		label: 'Time per decision',
		options: nums([[90, '90 seconds'], [60, '60 seconds'], [120, '2 minutes'], [0, 'No limit']]),
		chip: (v) => (v === '0' ? 'No timer' : `${v}s timer`)
	},
	{
		key: 'botSpeed',
		label: 'Bot speed',
		options: [
			{ value: 'normal', label: 'Normal' },
			{ value: 'slow', label: 'Slow' },
			{ value: 'fast', label: 'Fast' },
			{ value: 'instant', label: 'Instant' }
		],
		chip: (v) => `${v[0].toUpperCase()}${v.slice(1)} bots`
	},
	{
		key: 'deckValidationMode',
		label: 'Decks',
		options: [
			{ value: 'strict_commander', label: 'Commander legal only' },
			{ value: 'rule0_relaxed', label: 'Anything goes' }
		],
		chip: () => 'Any deck'
	},
	{
		key: 'allowUnsupportedCards',
		label: 'Cards you resolve by hand',
		options: [
			{ value: 'true', label: 'Allowed' },
			{ value: 'false', label: 'Not allowed' }
		],
		chip: () => 'Automated cards only'
	},
	{
		key: 'commanderDamageLethal',
		label: 'Lethal commander damage',
		options: nums([[21, '21'], [15, '15'], [25, '25'], [0, 'Off']]),
		chip: (v) => (v === '0' ? 'No commander damage' : `${v} commander damage`)
	},
	{
		key: 'commanderTaxIncrement',
		label: 'Commander tax',
		options: nums([[2, '2 more each time'], [1, '1 more each time'], [3, '3 more each time'], [0, 'None']]),
		chip: (v) => (v === '0' ? 'No commander tax' : `Commander tax ${v}`)
	},
	{
		key: 'poisonLethal',
		label: 'Lethal poison',
		options: nums([[10, '10'], [15, '15'], [20, '20'], [0, 'Off']]),
		chip: (v) => (v === '0' ? 'No poison loss' : `${v} poison`)
	}
];

export function ruleValue(rules: LobbyRulesConfig, key: keyof LobbyRulesConfig): string {
	return String(rules[key] ?? DEFAULT_LOBBY_RULES[key]);
}

/** Turns a picked option back into the value the rules want. */
export function rulePatch(key: keyof LobbyRulesConfig, value: string): Partial<LobbyRulesConfig> {
	const kind = typeof DEFAULT_LOBBY_RULES[key];
	return { [key]: kind === 'number' ? Number(value) : kind === 'boolean' ? value === 'true' : value };
}

/** One chip for each rule that differs from standard Commander. */
export function houseRules(rules: LobbyRulesConfig): string[] {
	return RULE_ROWS.filter((r) => ruleValue(rules, r.key) !== String(DEFAULT_LOBBY_RULES[r.key])).map((r) =>
		r.chip(ruleValue(rules, r.key))
	);
}

export function filledSeats(lobby: MagicLobby): number {
	return lobby.seats.filter((s) => s.userId !== null || s.isBot).length;
}

/** What stops the host from starting, in words, or '' when it can start. */
export function startBlocker(lobby: MagicLobby): string {
	if (filledSeats(lobby) < 2) return 'Invite someone or add a bot to start';
	if (lobby.rules.deckValidationMode === 'strict_commander') {
		const bad = lobby.seats.find((s) => (s.userId !== null || s.isBot) && !s.isDeckLegal);
		if (bad) return `${bad.username}'s deck isn't Commander legal`;
	}
	return '';
}

/** The deck to bring: the last one picked if it still exists, else the first that can be played. */
export function pickDeck(favourite: string, mine: MagicDeck[], starters: MagicDeck[]): MagicDeck | null {
	const all = [...mine, ...starters];
	return all.find((d) => d.id === favourite) ?? all.find((d) => d.isLegal) ?? all[0] ?? null;
}

/** Deck descriptions come from imports, and many hold only markup, links or a stock sentence. */
export function deckBlurb(text: string | undefined): string {
	const clean = (text ?? '')
		.replace(/\{"ops":.*$/s, '')
		.replace(/\[\[([^\]]*)\]\]/g, '$1')
		.replace(/(deck tech:?\s*)?https?:\/\/\S+/gi, '')
		.replace(/^Archidekt precon #\d+.*$/, '')
		.replace(/\s*—\s*/g, ', ')
		.replace(/\s+/g, ' ')
		.trim();
	if (clean.length <= 170) return clean;
	return `${clean.slice(0, 170).replace(/\s+\S*$/, '')}...`;
}

/** Cards in a pasted list, for the counter. */
export function countListCards(list: string): number {
	let total = 0;
	for (const raw of list.split('\n')) {
		const line = raw.trim();
		if (!line || line.startsWith('//') || line.startsWith('#') || /^(commander|deck|mainboard|main|sideboard|companion|maybeboard)s?:?$/i.test(line) || /^[a-z ]+:$/i.test(line)) continue;
		const m = line.match(/^(\d+)x?\s+/i);
		total += m ? parseInt(m[1], 10) || 1 : 1;
	}
	return total;
}

export type GroupBy = 'type' | 'cost' | 'colour' | 'name';
export interface CardGroup {
	name: string;
	count: number;
	entries: DeckCardEntry[];
}

const TYPE_GROUPS: Array<[string, string]> = [
	['Creature', 'Creatures'],
	['Planeswalker', 'Planeswalkers'],
	['Battle', 'Battles'],
	['Instant', 'Instants'],
	['Sorcery', 'Sorceries'],
	['Artifact', 'Artifacts'],
	['Enchantment', 'Enchantments']
];
const COLOUR_NAMES: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };

export function isLandCard(card: ScryfallCard): boolean {
	return resolveObjectFaces(card).types.includes('Land');
}

function typeGroup(card: ScryfallCard): string {
	const types: readonly string[] = resolveObjectFaces(card).types;
	// A land that is also a creature belongs with the lands: that's how people count them.
	if (types.includes('Land')) return 'Lands';
	return TYPE_GROUPS.find(([t]) => types.includes(t))?.[1] ?? 'Other';
}

function groupName(card: ScryfallCard, by: GroupBy): string {
	if (by === 'name') return 'All cards';
	if (by === 'type') return typeGroup(card);
	if (isLandCard(card)) return 'Lands';
	if (by === 'cost') return card.cmc >= 7 ? 'Costs 7 or more' : `Costs ${card.cmc}`;
	if (card.colors.length === 0) return 'Colourless';
	return card.colors.length > 1 ? 'Multicolour' : COLOUR_NAMES[card.colors[0]];
}

const GROUP_ORDER: Record<GroupBy, string[]> = {
	name: [],
	type: [...TYPE_GROUPS.map(([, n]) => n), 'Other', 'Lands'],
	cost: [...Array.from({ length: 7 }, (_, i) => `Costs ${i}`), 'Costs 7 or more', 'Lands'],
	colour: ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolour', 'Colourless', 'Lands']
};

export function groupCards(entries: readonly DeckCardEntry[], by: GroupBy): CardGroup[] {
	const groups = new Map<string, DeckCardEntry[]>();
	for (const e of entries) {
		const name = groupName(e.card, by);
		groups.set(name, [...(groups.get(name) ?? []), e]);
	}
	const byName = (a: DeckCardEntry, b: DeckCardEntry) => a.card.name.localeCompare(b.card.name);
	const rank = (n: string) => {
		const i = GROUP_ORDER[by].indexOf(n);
		return i < 0 ? 99 : i;
	};
	return [...groups]
		.sort(([a], [b]) => rank(a) - rank(b))
		.map(([name, list]) => ({
			name,
			count: list.reduce((n, e) => n + e.quantity, 0),
			entries: list.sort(by === 'name' ? byName : (a, b) => a.card.cmc - b.card.cmc || byName(a, b))
		}));
}

/** Spells at each cost, 0 to 7+. Lands are left out. */
export function manaCurve(deck: MagicDeck): number[] {
	const bars = Array<number>(8).fill(0);
	const add = (card: ScryfallCard, n: number) => {
		if (!isLandCard(card)) bars[Math.min(7, Math.max(0, Math.floor(card.cmc)))] += n;
	};
	for (const c of deck.commanders) add(c, 1);
	for (const e of deck.cards) add(e.card, e.quantity);
	return bars;
}

export function copiesInDeck(deck: MagicDeck, name: string): number {
	const low = name.toLowerCase();
	return (
		deck.commanders.filter((c) => c.name.toLowerCase() === low).length +
		deck.cards.filter((e) => e.card.name.toLowerCase() === low).reduce((n, e) => n + e.quantity, 0)
	);
}

/** A picture link safe to put inside CSS url("..."). */
export function cssUrl(url: string | undefined): string {
	return url ? `url("${url.replace(/["\\\n]/g, encodeURIComponent)}")` : 'none';
}
