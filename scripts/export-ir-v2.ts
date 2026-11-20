/**
 * IR v2 export bridge (`scripts/export-ir-v2.ts`):
 * Compiles TS IR v1 (`COMPILER_VERSION = 46`) into strict Rust `mtg-ir` v2 JSON (`IrV2Bundle`),
 * with deterministic ASCII-sorted `InternTables`, 53-bit `BigInt` `FilterFlags`, and strict
 * consumed-key assertions across every IR surface.
 *
 * Usage:
 *   node scripts/export-ir-v2.ts --precons --out /tmp/precons.ir-v2.json [--pretty]
 *   node scripts/export-ir-v2.ts --bulk /home/ryan/data/scryfall/oracle-cards.jsonl.gz --out /tmp/scryfall.ir-v2.json [--strict-precons] [--pretty]
 */
import { writeFileSync } from 'node:fs';

import { compileCard, COMPILER_VERSION } from '../src/lib/magic/compiler/index.ts';
import { PRECON_DECKS } from '../src/lib/magic/precons.ts';
import { normalizeScryfallCard } from '../src/lib/magic/scryfall.ts';
import { normalizeCounterName } from '../src/lib/magic/types.ts';
import { NON_GAME_LAYOUTS, preconCards, readBulk } from './magic-shared.ts';
import type { ScryfallCard } from '../src/lib/magic/types.ts';

const IR_V2_VERSION = 2;
const DEFAULT_BULK_PATH = '/home/ryan/data/scryfall/oracle-cards.jsonl.gz';
const FULL_BULK_CARD_THRESHOLD = 20_000;

// ---- CLI ------------------------------------------------------------------------------------

interface CliArgs {
	precons: boolean;
	bulk?: string;
	out: string;
	pretty: boolean;
	strictPrecons: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
	let precons = false;
	let bulk: string | undefined;
	let out: string | undefined;
	let pretty = false;
	let strictPrecons = false;

	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--precons') {
			precons = true;
		} else if (a === '--bulk') {
			const next = argv[i + 1];
			if (!next || next.startsWith('--')) {
				bulk = DEFAULT_BULK_PATH;
			} else {
				bulk = argv[++i];
			}
		} else if (a === '--out') {
			const next = argv[++i];
			if (!next) throw new Error('--out requires a file path');
			out = next;
		} else if (a === '--pretty') {
			pretty = true;
		} else if (a === '--strict-precons') {
			strictPrecons = true;
		} else {
			throw new Error(`Unknown CLI argument: ${a}`);
		}
	}

	if (!out) {
		throw new Error('Missing required --out <path>');
	}
	if (!precons && !bulk) {
		throw new Error('Specify either --precons or --bulk <path>');
	}
	if (precons && bulk) {
		throw new Error('Specify either --precons or --bulk, not both');
	}
	return { precons, bulk, out, pretty, strictPrecons };
}

// ---- Strict Consumed-Key Tracker ------------------------------------------------------------

class KeyTracker {
	readonly obj: Record<string, any>;
	readonly context: string;
	readonly consumed = new Set<string>();

	constructor(obj: Record<string, any>, context: string) {
		this.obj = obj;
		this.context = context;
	}

	has(key: string): boolean {
		return Object.prototype.hasOwnProperty.call(this.obj, key) && this.obj[key] !== undefined;
	}

	get<T = any>(key: string): T | undefined {
		this.consumed.add(key);
		return this.obj[key] as T | undefined;
	}

	mark(...keys: string[]): void {
		for (const k of keys) this.consumed.add(k);
	}

	assertAllConsumed(): void {
		for (const k of Object.keys(this.obj)) {
			if (this.obj[k] === undefined) continue;
			if (!this.consumed.has(k)) {
				throw new Error(
					`Unconsumed key "${k}" at ${this.context}: ${JSON.stringify(this.obj[k])}; keys=[${Object.keys(this.obj).join(', ')}]`
				);
			}
		}
	}
}

function track(obj: any, context: string): KeyTracker {
	if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
		throw new Error(`Expected plain object at ${context}, got ${JSON.stringify(obj)}`);
	}
	return new KeyTracker(obj as Record<string, any>, context);
}

function asciiSort(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

// ---- Deterministic Two-Pass Interner --------------------------------------------------------

class Interner {
	private subtypesSet = new Set<string>();
	private countersSet = new Set<string>();
	private keywordsSet = new Set<string>();

	private frozen = false;
	private subtypesList: string[] = [];
	private countersList: string[] = [];
	private keywordsList: string[] = [];
	private subtypeMap = new Map<string, number>();
	private counterMap = new Map<string, number>();
	private keywordMap = new Map<string, number>();

	subtype(raw: string): number {
		const key = raw.trim();
		if (!this.frozen) {
			this.subtypesSet.add(key);
			return 0;
		}
		const id = this.subtypeMap.get(key);
		if (id === undefined) throw new Error(`Uninterned subtype "${key}" in pass 2`);
		return id;
	}

	counter(raw: string): number {
		const trimmed = raw.trim();
		const norm = normalizeCounterName(trimmed) ?? trimmed.toLowerCase().replace(/\s+counters?$/, '').trim();
		if (!this.frozen) {
			this.countersSet.add(norm);
			return 0;
		}
		const id = this.counterMap.get(norm);
		if (id === undefined) throw new Error(`Uninterned counter "${norm}" (raw="${raw}") in pass 2`);
		return id;
	}

	keyword(raw: string): number {
		const norm = raw.trim().toLowerCase();
		if (!this.frozen) {
			this.keywordsSet.add(norm);
			return 0;
		}
		const id = this.keywordMap.get(norm);
		if (id === undefined) throw new Error(`Uninterned keyword "${norm}" (raw="${raw}") in pass 2`);
		return id;
	}

	freeze(): { subtypes: string[]; counters: string[]; keywords: string[] } {
		this.subtypesList = [...this.subtypesSet].sort(asciiSort);
		this.countersList = [...this.countersSet].sort(asciiSort);
		this.keywordsList = [...this.keywordsSet].sort(asciiSort);

		this.subtypeMap = new Map(this.subtypesList.map((s, i) => [s, i]));
		this.counterMap = new Map(this.countersList.map((s, i) => [s, i]));
		this.keywordMap = new Map(this.keywordsList.map((s, i) => [s, i]));
		this.frozen = true;

		return {
			subtypes: this.subtypesList,
			counters: this.countersList,
			keywords: this.keywordsList
		};
	}
}

// ---- Bitmasks & Primitives ------------------------------------------------------------------

const COLOR_BITS: Record<string, number> = {
	W: 1 << 0,
	U: 1 << 1,
	B: 1 << 2,
	R: 1 << 3,
	G: 1 << 4,
	C: 1 << 5
};

function colorMask(colors: readonly string[] | undefined, ctx: string): number {
	if (!colors || colors.length === 0) return 0;
	let mask = 0;
	for (const c of colors) {
		const up = c.toUpperCase();
		const bit = COLOR_BITS[up];
		if (bit === undefined) {
			throw new Error(`Unknown ColorMask token "${c}" at ${ctx}`);
		}
		mask |= bit;
	}
	return mask;
}

const CARD_TYPE_BITS: Record<string, number> = {
	land: 1 << 0,
	creature: 1 << 1,
	artifact: 1 << 2,
	enchantment: 1 << 3,
	planeswalker: 1 << 4,
	instant: 1 << 5,
	sorcery: 1 << 6,
	battle: 1 << 7,
	kindred: 1 << 8,
	tribal: 1 << 8,
	dungeon: 1 << 9,
	emblem: 1 << 10,
	conspiracy: 1 << 11,
	permanent: (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4) | (1 << 7)
};

// Non-standard Un-set / helper types observed in Scryfall bulk face characteristics.
const KNOWN_NON_STANDARD_TYPES = new Set([
	'card',
	'dragon',
	'eaturecray',
	'elemental',
	'ever',
	'goblin',
	'hero',
	'jaguar',
	'knights',
	'legend',
	'licid',
	'poly',
	'scariest',
	'see',
	'stickers',
	'summon',
	'universewalker',
	'wolf',
	"you'll"
]);

function cardTypeMask(types: readonly string[] | undefined, ctx: string, allowUnTokens = false): number {
	if (!types || types.length === 0) return 0;
	let mask = 0;
	for (const t of types) {
		const low = t.toLowerCase();
		const bit = CARD_TYPE_BITS[low];
		if (bit !== undefined) {
			mask |= bit;
		} else if (allowUnTokens && KNOWN_NON_STANDARD_TYPES.has(low)) {
			// Known non-standard face type token maps to 0 in CardTypeMask (per crates/mtg-ir/src/types.rs).
		} else {
			throw new Error(`Unknown CardTypeMask token "${t}" at ${ctx}`);
		}
	}
	return mask;
}

const SUPERTYPE_BITS: Record<string, number> = {
	basic: 1 << 0,
	legendary: 1 << 1,
	snow: 1 << 2,
	world: 1 << 3,
	ongoing: 1 << 4
};

const KNOWN_NON_STANDARD_SUPERTYPES = new Set(['host', 'token']);

function supertypeMask(supertypes: readonly string[] | undefined, ctx: string, allowUnTokens = false): number {
	if (!supertypes || supertypes.length === 0) return 0;
	let mask = 0;
	for (const s of supertypes) {
		const low = s.toLowerCase();
		const bit = SUPERTYPE_BITS[low];
		if (bit !== undefined) {
			mask |= bit;
		} else if (allowUnTokens && KNOWN_NON_STANDARD_SUPERTYPES.has(low)) {
			// Known non-standard face supertype token maps to 0.
		} else {
			throw new Error(`Unknown SupertypeMask token "${s}" at ${ctx}`);
		}
	}
	return mask;
}

const ZONE_BITS: Record<string, number> = {
	library: 1 << 0,
	hand: 1 << 1,
	battlefield: 1 << 2,
	graveyard: 1 << 3,
	exile: 1 << 4,
	command: 1 << 5,
	stack: 1 << 6,
	all: 0b0111_1111
};

function zoneMask(z: string | readonly string[] | undefined, ctx: string): number {
	if (z === undefined || z === null) return 0;
	const arr = Array.isArray(z) ? z : [z];
	let mask = 0;
	for (const item of arr) {
		const bit = ZONE_BITS[String(item)];
		if (bit === undefined) {
			throw new Error(`Unknown ZoneMask value "${item}" at ${ctx}`);
		}
		mask |= bit;
	}
	return mask;
}

function normalizeSpan(span: any, ctx: string): { start: number; end: number } {
	if (!span) return { start: 0, end: 0 };
	const t = track(span, `${ctx}.span`);
	const start = t.get<number>('start') ?? 0;
	const end = t.get<number>('end') ?? 0;
	t.assertAllConsumed();
	return { start, end };
}

function normalizeOp(op: string, ctx: string): string {
	if (op === '==' || op === '=') return '=';
	if (op === '>=' || op === '<=' || op === '>' || op === '<') return op;
	throw new Error(`Unknown CompareOp "${op}" at ${ctx}`);
}

// ---- ManaCost -------------------------------------------------------------------------------

const MANA_COLOR_SET = new Set(['W', 'U', 'B', 'R', 'G', 'C']);

function parseManaColorChar(s: string): string | null {
	return MANA_COLOR_SET.has(s) ? s : null;
}

function translateManaCost(raw: string | undefined): {
	generic: number;
	x_count: number;
	pips: any[];
	raw: string;
} {
	const text = raw ?? '';
	let generic = 0;
	let x_count = 0;
	const pips: any[] = [];

	let i = 0;
	while (i < text.length) {
		if (text[i] === '{') {
			const end = text.indexOf('}', i + 1);
			if (end !== -1) {
				const sym = text.slice(i + 1, end).toUpperCase();
				if (/^\d+$/.test(sym)) {
					const n = Number(sym);
					generic = Math.min(0xffff_ffff, generic + n);
				} else if (sym === 'X' || sym === 'Y' || sym === 'Z') {
					x_count = Math.min(255, x_count + 1);
				} else if (MANA_COLOR_SET.has(sym)) {
					pips.push({ colored: { color: sym } });
				} else if (sym === 'S') {
					pips.push('snow');
				} else {
					const parts = sym.split('/');
					if (parts.length === 2) {
						if (parts[0] === '2') {
							const mc = parseManaColorChar(parts[1]);
							if (mc) pips.push({ twoBrid: { color: mc } });
						} else if (parts[1] === 'P') {
							const mc = parseManaColorChar(parts[0]);
							if (mc) pips.push({ phyrexian: { color: mc } });
						} else if (parts[0] === 'C') {
							const mc = parseManaColorChar(parts[1]);
							if (mc) pips.push({ colorlessHybrid: { color: mc } });
						} else {
							const a = parseManaColorChar(parts[0]);
							const b = parseManaColorChar(parts[1]);
							if (a && b) pips.push({ hybrid: { a, b } });
						}
					} else if (parts.length === 3 && parts[2] === 'P') {
						const a = parseManaColorChar(parts[0]);
						const b = parseManaColorChar(parts[1]);
						if (a && b) pips.push({ hybridPhyrexian: { a, b } });
					}
				}
				i = end + 1;
				continue;
			}
		}
		i += 1;
	}

	return { generic, x_count, pips, raw: text };
}

// ---- Shared Filter & Cost Helpers -----------------------------------------------------------

function translateCounterTarget(raw: string, interner: Interner): any {
	if (raw === 'any') return 'any';
	if (raw === 'each') return 'each';
	return { specific: interner.counter(raw) };
}

function translateCompare(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const op = normalizeOp(t.get<string>('op')!, ctx);
	const value = translateAmount(t.get('value'), interner, `${ctx}.value`);
	t.assertAllConsumed();
	return { op, value };
}

function translatePlayerRelation(raw: string, ctx: string): string {
	switch (raw) {
		case 'you':
		case 'opponent':
		case 'each_opponent':
		case 'each_player':
		case 'any':
		case 'target':
			return raw;
		case 'eachOpponent':
			return 'each_opponent';
		case 'eachPlayer':
			return 'each_player';
		default:
			throw new Error(`Unknown PlayerRelation "${raw}" at ${ctx}`);
	}
}

function translatePlayerFilter(raw: any, ctx: string): { relation: string } {
	const t = track(raw, ctx);
	const relation = translatePlayerRelation(t.get<string>('relation')!, ctx);
	t.assertAllConsumed();
	return { relation };
}

function translateRelativeControl(raw: string, ctx: string): string {
	switch (raw) {
		case 'you':
		case 'opponent':
		case 'opponents':
		case 'all':
		case 'any':
			return raw;
		default:
			throw new Error(`Unknown RelativeControl "${raw}" at ${ctx}`);
	}
}

// ---- ObjectFilter ---------------------------------------------------------------------------

function translateObjectFilter(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const zones = zoneMask(t.get('zone'), `${ctx}.zone`);
	const stack_kind = t.get<string>('stackKind') ?? null;

	const extra: any[] = [];
	const rawTypes = t.get<string[]>('types');
	const hasPlayerOnly = Array.isArray(rawTypes) && rawTypes.includes('__player_only__');
	const filteredTypes = hasPlayerOnly ? rawTypes.filter((x) => x !== '__player_only__') : rawTypes;
	if (hasPlayerOnly) extra.push('playerOnly');

	const types_any = cardTypeMask(filteredTypes, `${ctx}.types`, true);
	const types_all = cardTypeMask(t.get('allTypes'), `${ctx}.allTypes`, true);
	const types_none = cardTypeMask(t.get('notTypes'), `${ctx}.notTypes`, true);

	const supertypes_any = supertypeMask(t.get('supertypes'), `${ctx}.supertypes`, true);
	const supertypes_none = supertypeMask(t.get('notSupertypes'), `${ctx}.notSupertypes`, true);

	const colors_any = colorMask(t.get('colors'), `${ctx}.colors`);
	const colors_all = colorMask(t.get('allColors'), `${ctx}.allColors`);
	const colors_none = colorMask(t.get('notColors'), `${ctx}.notColors`);

	const subtypes_any = ((t.get<string[]>('subtypes') ?? []) as string[]).map((s) => interner.subtype(s));
	const subtypes_all = ((t.get<string[]>('allSubtypes') ?? []) as string[]).map((s) => interner.subtype(s));
	const subtypes_none = ((t.get<string[]>('notSubtypes') ?? []) as string[]).map((s) => interner.subtype(s));

	const ctrlRaw = t.get<string>('controller');
	const controller = ctrlRaw !== undefined ? translateRelativeControl(ctrlRaw, `${ctx}.controller`) : null;
	const ownRaw = t.get<string>('owner');
	const owner = ownRaw !== undefined ? translateRelativeControl(ownRaw, `${ctx}.owner`) : null;

	let flags = 0n;
	const setBit = (bit: number) => {
		flags |= 1n << BigInt(bit);
	};
	const tri = (key: string, posBit: number, negBit: number) => {
		const v = t.get<boolean>(key);
		if (v === true) setBit(posBit);
		else if (v === false) setBit(negBit);
	};
	const monoFlag = (key: string, bit: number) => {
		const v = t.get<boolean>(key);
		if (v === true) setBit(bit);
		else if (v === false) throw new Error(`Unexpected false for mono-flag "${key}" at ${ctx}`);
	};

	if (t.get<boolean>('other') === true) setBit(0);
	if (t.get<boolean>('notSelf') === true) extra.push('notSelf');
	tri('tapped', 1, 2);
	tri('token', 3, 4);
	tri('attacking', 5, 6);
	tri('blocking', 7, 8);
	tri('isCommander', 9, 10);
	tri('multicolored', 11, 12);
	tri('monocolored', 13, 14);
	const isColored = t.get<boolean>('isColored');
	if (isColored === true) setBit(15);
	else if (isColored === false) setBit(16);
	tri('faceDown', 17, 18);
	monoFlag('historic', 19);
	tri('modified', 20, 21);
	monoFlag('outlaw', 22);
	tri('equipped', 23, 24);
	tri('enchanted', 25, 26);
	monoFlag('enchantedOrEquipped', 27);
	tri('hasAnyCounter', 28, 29);
	monoFlag('attackingOrBlocking', 30);
	monoFlag('unblockedAttacker', 31);
	tri('enteredThisTurn', 32, 33);
	if (t.get<boolean>('notEnteredThisTurn') === true) setBit(33);
	monoFlag('dealtDamageThisTurn', 34);
	monoFlag('saddled', 35);
	tri('monstrous', 36, 37);
	tri('suspected', 38, 39);
	tri('isPrepared', 40, 41);
	tri('renowned', 42, 43);
	monoFlag('goaded', 44);
	monoFlag('hasAdventure', 45);
	monoFlag('hasXInManaCost', 46);
	monoFlag('kickedSpell', 47);
	monoFlag('bargainedSpell', 48);
	monoFlag('wasNotCast', 49);
	if (t.get<boolean>('castNotFromHand') === true || t.get<boolean>('castFromOutsideHand') === true) {
		setBit(50);
	}
	monoFlag('withCyclingAbility', 51);
	monoFlag('artifactEnchantmentOrToken', 52);

	const mvRaw = t.get('manaValue');
	const mvCmpRaw = t.get('manaValueCompare');
	const mana_value = mvRaw !== undefined
		? translateCompare(mvRaw, interner, `${ctx}.manaValue`)
		: mvCmpRaw !== undefined
			? translateCompare(mvCmpRaw, interner, `${ctx}.manaValueCompare`)
			: null;

	const powerRaw = t.get('power');
	const power = powerRaw !== undefined ? translateCompare(powerRaw, interner, `${ctx}.power`) : null;
	const toughRaw = t.get('toughness');
	const toughness = toughRaw !== undefined ? translateCompare(toughRaw, interner, `${ctx}.toughness`) : null;

	// Predicates routed to `extra`
	const named = t.get<string>('named');
	if (named !== undefined) extra.push({ named: { name: named } });

	const controllerRef = t.get('controllerRef');
	if (controllerRef !== undefined) {
		extra.push({ controllerRef: { player: translatePlayerRef(controllerRef, interner, `${ctx}.controllerRef`) } });
	}
	const ownerRef = t.get('ownerRef');
	if (ownerRef !== undefined) {
		extra.push({ ownerRef: { player: translatePlayerRef(ownerRef, interner, `${ctx}.ownerRef`) } });
	}
	const ctrlNotOwn = t.get<string>('controllerAndNotOwner');
	if (ctrlNotOwn !== undefined) {
		extra.push({ controllerAndNotOwner: { relation: translateRelativeControl(ctrlNotOwn, `${ctx}.controllerAndNotOwner`) } });
	}
	if (t.get<boolean>('sameOwnerAsSource')) extra.push('sameOwnerAsSource');
	if (t.get<boolean>('controlledByEnchantedPlayer')) extra.push('controlledByEnchantedPlayer');
	if (t.get<boolean>('controlledByChosenPlayer')) extra.push('controlledByChosenPlayer');
	const ctrlOfTargetIdx = t.get<number>('controllerOfTargetIndex');
	if (ctrlOfTargetIdx !== undefined) extra.push({ controllerOfTarget: { index: ctrlOfTargetIdx } });
	if (t.get<boolean>('controllerOfEventObject')) extra.push('controllerOfEventObject');
	if (t.get<boolean>('controllerDealtCombatDamageBySelfThisTurn')) extra.push('controllerDealtCombatDamageBySelfThisTurn');
	if (t.get<boolean>('differentControllers')) extra.push('differentControllers');

	const hasKeywords = t.get<string[]>('hasKeywords');
	if (hasKeywords !== undefined) {
		extra.push({ hasKeywords: { keywords: hasKeywords.map((k) => interner.keyword(k)) } });
	}
	const lacksKeywords = t.get<string[]>('lacksKeywords');
	if (lacksKeywords !== undefined) {
		extra.push({ lacksKeywords: { keywords: lacksKeywords.map((k) => interner.keyword(k)) } });
	}
	const hasCounters = t.get<string>('hasCounters');
	if (hasCounters !== undefined) {
		if (hasCounters === 'any') setBit(28);
		else extra.push({ hasCounter: { counter: translateCounterTarget(hasCounters, interner) } });
	}
	const notHasCounters = t.get<string>('notHasCounters');
	if (notHasCounters !== undefined) {
		if (notHasCounters === 'any') setBit(29);
		else extra.push({ lacksCounter: { counter: translateCounterTarget(notHasCounters, interner) } });
	}

	if (t.get<boolean>('exiledWithSelf')) extra.push('exiledWithSelf');
	if (t.get<boolean>('exiledByAnyPlayer')) extra.push('exiledByAnyPlayer');
	if (t.get<boolean>('assimilatedWithSelf')) extra.push('assimilatedWithSelf');
	if (t.get<boolean>('createdWithSelf')) extra.push('createdWithSelf');
	if (t.get<boolean>('pairedWithSource')) extra.push('pairedWithSource');
	if (t.get<boolean>('chosenObject')) extra.push('chosenObject');

	const attachedToRef = t.get<string>('attachedToRef');
	if (attachedToRef !== undefined) {
		extra.push({ attachedToRef: { host: attachedToRef === 'self' ? 'selfObj' : attachedToRef } });
	}
	if (t.get<boolean>('hasAnotherAuraAttached')) extra.push('hasAnotherAuraAttached');
	if (t.get<boolean>('ofChosenType')) extra.push('ofChosenType');
	if (t.get<boolean>('notOfChosenType')) extra.push('notOfChosenType');
	if (t.get<boolean>('ofChosenColor')) extra.push('ofChosenColor');
	if (t.get<boolean>('ofChosenName')) extra.push('ofChosenName');
	if (t.get<boolean>('sameNameAsSource')) extra.push('sameNameAsSource');
	if (t.get<boolean>('notSameNameAsSource')) extra.push('notSameNameAsSource');
	if (t.get<boolean>('sameNameAsAffected')) extra.push('sameNameAsAffected');
	if (t.get<boolean>('sameNameAsLinkedExile')) extra.push('sameNameAsLinkedExile');
	if (t.get<boolean>('sameNameAsNontokenPermanent')) extra.push('sameNameAsNontokenPermanent');

	const sameNameAsTarget = t.get<boolean>('sameNameAsTarget');
	const sameNameAsTargetIdx = t.get<number>('sameNameAsTargetIndex');
	if (sameNameAsTarget || sameNameAsTargetIdx !== undefined) {
		extra.push({ sameNameAsTarget: { index: sameNameAsTargetIdx ?? 0 } });
	}

	if (t.get<boolean>('sharesTypeWithCommander')) extra.push('sharesTypeWithCommander');
	if (t.get<boolean>('sharesColorWithSelf')) extra.push('sharesColorWithSelf');
	if (t.get<boolean>('sharesColorWithSpell')) extra.push('sharesColorWithSpell');
	if (t.get<boolean>('sharesCreatureTypeWithSelf')) extra.push('sharesCreatureTypeWithSelf');
	if (t.get<boolean>('sharesCardTypeWithExiled')) extra.push('sharesCardTypeWithExiled');
	const sharesBinding = t.get<string>('sharesCardTypeWithBinding');
	if (sharesBinding !== undefined) extra.push({ sharesCardTypeWithBinding: { binding: sharesBinding } });
	if (t.get<boolean>('sharesSubtypeWithSacrificed')) extra.push('sharesSubtypeWithSacrificed');

	if (t.get<boolean>('targetsSelf')) extra.push('targetsSelf');
	if (t.get<boolean>('targetsAttached')) extra.push('targetsAttached');
	const targetsFilter = t.get('targetsFilter');
	if (targetsFilter !== undefined) extra.push({ targetsFilter: { filter: translateObjectFilter(targetsFilter, interner, `${ctx}.targetsFilter`) } });
	const targetsYouOrFilter = t.get('targetsYouOrFilter');
	if (targetsYouOrFilter !== undefined) extra.push({ targetsYouOrFilter: { filter: translateObjectFilter(targetsYouOrFilter, interner, `${ctx}.targetsYouOrFilter`) } });
	const targetsPlayerFilter = t.get('targetsPlayerFilter');
	if (targetsPlayerFilter !== undefined) extra.push({ targetsPlayer: { player: translatePlayerFilter(targetsPlayerFilter, `${ctx}.targetsPlayerFilter`) } });
	if (t.get<boolean>('withSingleTarget')) extra.push('withSingleTarget');
	const singleTargetFilter = t.get('singleTargetFilter');
	if (singleTargetFilter !== undefined) extra.push({ singleTargetFilter: { filter: translateObjectFilter(singleTargetFilter, interner, `${ctx}.singleTargetFilter`) } });
	const singleTargetPlayer = t.get('singleTargetPlayer');
	if (singleTargetPlayer !== undefined) extra.push({ singleTargetPlayer: { player: translatePlayerFilter(singleTargetPlayer, `${ctx}.singleTargetPlayer`) } });
	const abilitySourceFilter = t.get('abilitySourceFilter');
	if (abilitySourceFilter !== undefined) extra.push({ abilitySourceFilter: { filter: translateObjectFilter(abilitySourceFilter, interner, `${ctx}.abilitySourceFilter`) } });

	const cfz = t.get<string>('castFromZone');
	const cfzf = t.get<string>('castFromZoneFilter');
	const cfzs = t.get<string[]>('castFromZones');
	let castZones = 0;
	if (cfz === 'notHand') setBit(50);
	else if (cfz !== undefined) castZones |= zoneMask(cfz, `${ctx}.castFromZone`);
	if (cfzf !== undefined) castZones |= zoneMask(cfzf, `${ctx}.castFromZoneFilter`);
	if (cfzs !== undefined) castZones |= zoneMask(cfzs, `${ctx}.castFromZones`);
	if (castZones !== 0) extra.push({ castFromZones: { zones: castZones } });

	const parity = t.get<string>('manaValueParity');
	if (parity !== undefined) extra.push({ manaValueParity: { parity } });
	if (t.get<boolean>('manaValueEqualsSourcePower')) extra.push('manaValueEqualsSourcePower');
	if (t.get<boolean>('manaValueEqualsChosenNumber')) extra.push('manaValueEqualsChosenNumber');
	if (t.get<boolean>('manaValueLteEventObject')) extra.push('manaValueLteEventObject');
	if (t.get<boolean>('manaValueLtRevealedCostCard')) extra.push('manaValueLtRevealedCostCard');
	if (t.get<boolean>('manaValueLteEventAmount')) extra.push('manaValueLteEventAmount');
	if (t.get<boolean>('manaValueLteTotalCounters')) extra.push('manaValueLteTotalCounters');
	if (t.get<boolean>('powerGreaterThanBase')) extra.push('powerGreaterThanBase');
	if (t.get<boolean>('powerEqualsToughness')) extra.push('powerEqualsToughness');
	if (t.get<boolean>('toughnessGreaterThanPower')) extra.push('toughnessGreaterThanPower');
	if (t.get<boolean>('powerLessThanSource')) extra.push('powerLessThanSource');
	if (t.get<boolean>('powerLtSelf')) extra.push('powerLtSelf');
	if (t.get<boolean>('powerLteRevealedCostCard')) extra.push('powerLteRevealedCostCard');

	const pot = t.get('powerOrToughness');
	if (pot !== undefined) extra.push({ powerOrToughness: { cmp: translateCompare(pot, interner, `${ctx}.powerOrToughness`) } });
	const bpot = t.get('basePowerOrToughness');
	if (bpot !== undefined) extra.push({ basePowerOrToughness: { cmp: translateCompare(bpot, interner, `${ctx}.basePowerOrToughness`) } });

	if (t.get<boolean>('untappedNonattackingSummoningReady')) extra.push('untappedNonattackingSummoningReady');
	if (t.get<boolean>('dealtDamageByAttachedThisTurn')) extra.push('dealtDamageByAttachedThisTurn');

	const greatestStat = t.get<string>('greatestStatAmongControlled');
	const greatestScope = t.get<string[]>('greatestStatAmongControlledTypes');
	if (greatestStat !== undefined) {
		extra.push({
			greatestStatAmongControlled: {
				stat: greatestStat,
				scope_types: cardTypeMask(greatestScope, `${ctx}.greatestStatAmongControlledTypes`)
			}
		});
	}
	const leastStat = t.get<string>('leastStatAmongControlled');
	if (leastStat !== undefined) extra.push({ leastStatAmongControlled: { stat: leastStat } });
	if (t.get<boolean>('greatestPowerAmongAll')) extra.push('greatestPowerAmongAll');
	if (t.get<boolean>('enteredGraveyardFromBattlefieldThisTurn')) extra.push('enteredGraveyardFromBattlefieldThisTurn');
	if (t.get<boolean>('putIntoGraveyardFromNonBattlefieldThisTurn')) extra.push('putIntoGraveyardFromNonBattlefieldThisTurn');
	if (t.get<boolean>('notYetChosenInStep')) extra.push('notYetChosenInStep');

	const anyOf = t.get<any[]>('anyOf');
	if (anyOf !== undefined) {
		extra.push({ anyOf: { filters: anyOf.map((sub, idx) => translateObjectFilter(sub, interner, `${ctx}.anyOf[${idx}]`)) } });
	}

	t.assertAllConsumed();

	return {
		zones,
		stack_kind,
		types_any,
		types_all,
		types_none,
		supertypes_any,
		supertypes_none,
		colors_any,
		colors_all,
		colors_none,
		subtypes_any,
		subtypes_all,
		subtypes_none,
		controller,
		owner,
		flags: Number(flags),
		mana_value,
		power,
		toughness,
		extra
	};
}

// ---- PlainManaFilter & TargetSpec -----------------------------------------------------------

function translatePlainManaFilter(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const out = {
		types_any: cardTypeMask(t.get('types'), `${ctx}.types`, true),
		types_all: cardTypeMask(t.get('allTypes'), `${ctx}.allTypes`, true),
		types_none: cardTypeMask(t.get('notTypes'), `${ctx}.notTypes`, true),
		supertypes_any: supertypeMask(t.get('supertypes'), `${ctx}.supertypes`, true),
		supertypes_none: supertypeMask(t.get('notSupertypes'), `${ctx}.notSupertypes`, true),
		subtypes_any: ((t.get<string[]>('subtypes') ?? []) as string[]).map((s) => interner.subtype(s)),
		colors_any: colorMask(t.get('colors'), `${ctx}.colors`),
		colors_none: colorMask(t.get('notColors'), `${ctx}.notColors`),
		multicolored: t.get<boolean>('multicolored') ?? null,
		monocolored: t.get<boolean>('monocolored') ?? null,
		colorless: t.get<boolean>('colorless') ?? null,
		min_mana_value: t.get<number>('minManaValue') ?? null,
		max_mana_value: t.get<number>('maxManaValue') ?? null,
		has_keywords: ((t.get<string[]>('hasKeywords') ?? []) as string[]).map((k) => interner.keyword(k)),
		cast_from_zone: t.get<string>('castFromZone') ?? null,
		of_chosen_type: Boolean(t.get<boolean>('ofChosenType')),
		any_of: ((t.get<any[]>('anyOf') ?? []) as any[]).map((sub, i) =>
			translatePlainManaFilter(sub, interner, `${ctx}.anyOf[${i}]`)
		)
	};
	t.assertAllConsumed();
	return out;
}

function translateTargetSpec(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const kind = t.get<string>('kind')!;
	const filterRaw = t.get('filter');
	const filter = filterRaw !== undefined ? translateObjectFilter(filterRaw, interner, `${ctx}.filter`) : translateObjectFilter({}, interner, `${ctx}.filter`);
	const playerRaw = t.get('player');
	const player = playerRaw !== undefined ? translatePlayerFilter(playerRaw, `${ctx}.player`) : null;
	const min = t.get<number>('min') ?? 1;
	const max = t.get<number>('max') ?? 1;
	const same_owner = Boolean(t.get<boolean>('sameOwner'));
	const condRaw = t.get('condition');
	const condition = condRaw !== undefined ? translateCondition(condRaw, interner, `${ctx}.condition`) : null;
	const other_target = Boolean(t.get<boolean>('otherTarget'));
	const divRaw = t.get('divideTotal');
	const divide_total = divRaw !== undefined ? translateAmount(divRaw, interner, `${ctx}.divideTotal`) : null;
	const with_single_target = Boolean(t.get<boolean>('withSingleTarget'));
	const dynRaw = t.get('dynamicCount');
	const dynamic_count = dynRaw !== undefined ? translateAmount(dynRaw, interner, `${ctx}.dynamicCount`) : null;
	const dynamic_up_to = Boolean(t.get<boolean>('dynamicUpTo'));
	const max_total_mana_value = t.get<number>('maxTotalManaValue') ?? null;
	const also_spells = Boolean(t.get<boolean>('alsoSpells'));
	const per_opponent = Boolean(t.get<boolean>('perOpponent'));
	const different_controllers = Boolean(t.get<boolean>('differentControllers'));
	const chosen_by_event_player = Boolean(t.get<boolean>('chosenByEventPlayer'));
	const shares_card_type_with_target = t.get<number>('sharesCardTypeWithTargetIndex') ?? null;
	const zones = zoneMask(t.get('zones'), `${ctx}.zones`);
	t.assertAllConsumed();
	return {
		kind,
		filter,
		player,
		min,
		max,
		same_owner,
		condition,
		other_target,
		divide_total,
		with_single_target,
		dynamic_count,
		dynamic_up_to,
		max_total_mana_value,
		also_spells,
		per_opponent,
		different_controllers,
		chosen_by_event_player,
		shares_card_type_with_target,
		zones
	};
}

// ---- CostDef & CostDelta & ManaSpendingRestriction ------------------------------------------

function translateCostObjectTarget(raw: any, interner: Interner, ctx: string): any {
	if (raw === 'self' || raw === 'this') return 'selfObj';
	return { filter: { filter: translateObjectFilter(raw, interner, ctx) } };
}

function translateCostCount(raw: any, interner: Interner, ctx: string): any {
	if (raw === undefined) return { const: { n: 1 } };
	if (typeof raw === 'number') return { const: { n: raw } };
	return translateAmount(raw, interner, ctx);
}

function translateCostDelta(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const mode = t.get<string>('mode')!;
	const generic = t.get<number>('generic') ?? 0;
	const perRaw = t.get('per') ?? t.get('times');
	const per = perRaw !== undefined ? translateAmount(perRaw, interner, `${ctx}.per`) : null;
	const additional_costs = ((t.get<any[]>('additionalCosts') ?? []) as any[]).map((c, i) =>
		translateCostDef(c, interner, `${ctx}.additionalCosts[${i}]`)
	);
	const coloredRaw = t.get<Record<string, number>>('colored');
	const colored = coloredRaw
		? Object.entries(coloredRaw)
				.filter(([, count]) => count !== undefined && count !== 0)
				.sort(([a], [b]) => asciiSort(a, b))
				.map(([color, count]) => ({ color, count }))
		: [];
	const hybrid_colored = t.get<Array<[string, string]>>('hybridColored') ?? [];
	const colored_only = Boolean(t.get<boolean>('coloredOnly'));
	const min_total_mana = t.get<number>('minTotalMana') ?? null;
	const max_reduction = t.get<number>('maxReduction') ?? null;
	const per_target_life = t.get<number>('perTargetLife') ?? null;
	t.assertAllConsumed();
	return {
		mode,
		generic,
		per,
		additional_costs,
		colored,
		hybrid_colored,
		colored_only,
		min_total_mana,
		max_reduction,
		per_target_life
	};
}

function translateManaSpendingRestriction(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	let allow_spells: any = null;
	const asRaw = t.get('allowSpells');
	if (asRaw !== undefined) {
		const ast = track(asRaw, `${ctx}.allowSpells`);
		const fRaw = ast.get('filter');
		const afRaw = ast.get('altFilter');
		allow_spells = {
			filter: fRaw !== undefined ? translatePlainManaFilter(fRaw, interner, `${ctx}.allowSpells.filter`) : null,
			has_x_in_cost: Boolean(ast.get<boolean>('hasXInCost')),
			without_x_in_cost: Boolean(ast.get<boolean>('withoutXInCost')),
			is_commander: Boolean(ast.get<boolean>('isCommander')),
			alt_filter: afRaw !== undefined ? translatePlainManaFilter(afRaw, interner, `${ctx}.allowSpells.altFilter`) : null,
			alt_has_x_in_cost: Boolean(ast.get<boolean>('altHasXInCost'))
		};
		ast.assertAllConsumed();
	}

	let allow_abilities: any = null;
	const aaRaw = t.get('allowAbilities');
	if (aaRaw !== undefined) {
		const aat = track(aaRaw, `${ctx}.allowAbilities`);
		const sfRaw = aat.get('sourceFilter');
		allow_abilities = {
			any_ability: Boolean(aat.get<boolean>('anyAbility')),
			source_filter: sfRaw !== undefined ? translatePlainManaFilter(sfRaw, interner, `${ctx}.allowAbilities.sourceFilter`) : null,
			foretell: Boolean(aat.get<boolean>('foretell'))
		};
		aat.assertAllConsumed();
	}

	const out = {
		allow_spells,
		allow_abilities,
		source_chosen_subtype: t.get<string>('sourceChosenSubType') ?? null,
		disallow_generic: Boolean(t.get<boolean>('disallowGeneric')),
		on_spend_cant_be_countered: Boolean(t.get<boolean>('onSpendCantBeCountered')),
		on_spend_commander_bonus_counters: Boolean(t.get<boolean>('onSpendCommanderBonusCounters'))
	};
	t.assertAllConsumed();
	return out;
}

function translateCostDef(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const k = t.get<string>('k')!;
	let res: any;
	switch (k) {
		case 'mana':
			res = {
				mana: {
					cost: translateManaCost(t.get<string>('cost')),
					x_spend_colors: colorMask(t.get('xSpendColors'), `${ctx}.xSpendColors`),
					x_colored_only: Boolean(t.get<boolean>('xColoredOnly')),
					x_max_one_per_color: Boolean(t.get<boolean>('xMaxOnePerColor'))
				}
			};
			break;
		case 'tapSelf':
		case 'tapAttached':
		case 'exertSelf':
		case 'discardHand':
		case 'discardLastDrawnThisTurn':
		case 'revealHand':
		case 'revealSelfFromHand':
		case 'unattachSelf':
		case 'flipCoin':
		case 'chooseCreatureType':
		case 'revealChosenPlayer':
		case 'revealChosenSubType':
		case 'payAttachedManaCost':
		case 'exileFaceDownPermanentFaceUp':
			res = k;
			break;
		case 'untapSelf':
			res = { untapSelf: { via_symbol: t.get<boolean>('viaSymbol') ?? true } };
			break;
		case 'tapOthers':
			res = {
				tapOthers: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					share_creature_type: Boolean(t.get<boolean>('shareCreatureType'))
				}
			};
			break;
		case 'untapOthers':
			res = {
				untapOthers: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`)
				}
			};
			break;
		case 'sacrifice':
			res = {
				sacrifice: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					target: translateCostObjectTarget(t.get('filter'), interner, `${ctx}.filter`),
					sacrifice_all: Boolean(t.get<boolean>('sacrificeAll')),
					half_rounded_up: Boolean(t.get<boolean>('halfRoundedUp')),
					attached_creature: Boolean(t.get<boolean>('attachedCreature')),
					one_or_more: Boolean(t.get<boolean>('oneOrMore')),
					up_to: t.get<number>('upTo') ?? null,
					different_names: Boolean(t.get<boolean>('differentNames'))
				}
			};
			break;
		case 'discard': {
			const f = t.get('filter');
			const sameNameCtrl = t.get('sameNameAsControlledFilter');
			res = {
				discard: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					target: f !== undefined ? translateCostObjectTarget(f, interner, `${ctx}.filter`) : null,
					random: Boolean(t.get<boolean>('random')),
					same_name_pair: Boolean(t.get<boolean>('sameNamePair')),
					same_name_as_controlled:
						sameNameCtrl !== undefined ? translateObjectFilter(sameNameCtrl, interner, `${ctx}.sameNameAsControlledFilter`) : null,
					different_names: Boolean(t.get<boolean>('differentNames'))
				}
			};
			break;
		}
		case 'payLife':
			res = {
				payLife: {
					amount: translateCostCount(t.get('amount'), interner, `${ctx}.amount`),
					half_life_rounded_up: Boolean(t.get<boolean>('halfLifeRoundedUp'))
				}
			};
			break;
		case 'opponentGainsLife':
			res = {
				opponentGainsLife: {
					amount: translateCostCount(t.get('amount'), interner, `${ctx}.amount`),
					each_other_player: Boolean(t.get<boolean>('eachOtherPlayer'))
				}
			};
			break;
		case 'loyalty': {
			const signRaw = t.get<string>('sign');
			const sign = signRaw === '+' ? 'plus' : signRaw === '-' ? 'minus' : null;
			res = {
				loyalty: {
					delta: t.get<number>('delta') ?? 0,
					is_x: Boolean(t.get<boolean>('isX')),
					sign
				}
			};
			break;
		}
		case 'removeCounters':
			res = {
				removeCounters: {
					counter: translateCounterTarget(t.get<string>('counter')!, interner),
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					remove_all: Boolean(t.get<boolean>('removeAll')),
					from: translateCostObjectTarget(t.get('from'), interner, `${ctx}.from`),
					among: Boolean(t.get<boolean>('among')),
					one_or_more: Boolean(t.get<boolean>('oneOrMore')),
					or_suspended_you_own: Boolean(t.get<boolean>('orSuspendedYouOwn'))
				}
			};
			break;
		case 'putCounters':
			res = {
				putCounters: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					counter: interner.counter(t.get<string>('counter')!),
					on: translateCostObjectTarget(t.get('on'), interner, `${ctx}.on`)
				}
			};
			break;
		case 'exileFrom': {
			const f = t.get('filter');
			const minAmt = t.get('minTotalManaValueAmount');
			const minCol = t.get('minColoredManaSymbols');
			let min_colored_mana_symbols: any = null;
			if (minCol !== undefined) {
				const mct = track(minCol, `${ctx}.minColoredManaSymbols`);
				min_colored_mana_symbols = { color: mct.get<string>('color')!, min: mct.get<number>('min')! };
				mct.assertAllConsumed();
			}
			res = {
				exileFrom: {
					zone: t.get<string>('zone')!,
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					target: f !== undefined ? translateCostObjectTarget(f, interner, `${ctx}.filter`) : null,
					from_top: Boolean(t.get<boolean>('fromTop')),
					any_graveyard: Boolean(t.get<boolean>('anyGraveyard')),
					single_graveyard: Boolean(t.get<boolean>('singleGraveyard')),
					min_total_mana_value: t.get<number>('minTotalManaValue') ?? null,
					min_total_mana_value_amount:
						minAmt !== undefined ? translateAmount(minAmt, interner, `${ctx}.minTotalManaValueAmount`) : null,
					min_colored_mana_symbols,
					collect_evidence: Boolean(t.get<boolean>('collectEvidence')),
					one_or_more: Boolean(t.get<boolean>('oneOrMore')),
					total_mana_value_equals_x: Boolean(t.get<boolean>('totalManaValueEqualsX')),
					and_other_same_name_count: t.get<number>('andOtherSameNameCount') ?? null
				}
			};
			break;
		}
		case 'revealFromHand': {
			const f = t.get('filter');
			res = {
				revealFromHand: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					target: f !== undefined ? translateCostObjectTarget(f, interner, `${ctx}.filter`) : null,
					share_color: Boolean(t.get<boolean>('shareColor'))
				}
			};
			break;
		}
		case 'choice':
			res = {
				choice: {
					options: (t.get<any[][]>('options') ?? []).map((opt, oi) =>
						opt.map((c, ci) => translateCostDef(c, interner, `${ctx}.options[${oi}][${ci}]`))
					),
					forage: Boolean(t.get<boolean>('forage'))
				}
			};
			break;
		case 'optional':
			res = {
				optional: {
					cost: (t.get<any[]>('cost') ?? []).map((c, ci) => translateCostDef(c, interner, `${ctx}.cost[${ci}]`))
				}
			};
			break;
		case 'tapSubsetSum': {
			const metric = t.get<string>('metric');
			if (metric !== undefined && metric !== 'power') {
				throw new Error(`Unexpected tapSubsetSum.metric "${metric}" at ${ctx}`);
			}
			res = {
				tapSubsetSum: {
					min_total: translateAmount(t.get('minTotal'), interner, `${ctx}.minTotal`),
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					exclude_self: Boolean(t.get<boolean>('excludeSelf')),
					restriction_tag: t.get<string>('restrictionTag') ?? null
				}
			};
			break;
		}
		case 'payEnergy':
			res = { payEnergy: { count: translateCostCount(t.get('count'), interner, `${ctx}.count`) } };
			break;
		case 'returnToHand':
			res = {
				returnToHand: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					target: translateCostObjectTarget(t.get('filter'), interner, `${ctx}.filter`)
				}
			};
			break;
		case 'mill':
			res = { mill: { count: translateCostCount(t.get('count'), interner, `${ctx}.count`) } };
			break;
		case 'waterbend':
			res = { waterbend: { cost: translateManaCost(t.get<string>('cost')) } };
			break;
		case 'behold':
			res = {
				behold: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					exile: Boolean(t.get<boolean>('exile'))
				}
			};
			break;
		case 'beholdOrChoose':
			res = {
				beholdOrChoose: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					of_chosen_creature_type: Boolean(t.get<boolean>('ofChosenCreatureType'))
				}
			};
			break;
		case 'putFromHandOnTopOfLibrary': {
			const f = t.get('filter');
			res = {
				putFromHandOnTopOfLibrary: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'putOnBottomOfLibrary': {
			const f = t.get('filter');
			res = {
				putOnBottomOfLibrary: {
					from: t.get<string>('from')!,
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					target: f !== undefined ? translateCostObjectTarget(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'processOpponentExile': {
			const f = t.get('filter');
			res = {
				processOpponentExile: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'putExiledWithSelfToGraveyard': {
			const f = t.get('filter');
			res = {
				putExiledWithSelfToGraveyard: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'unattachOther':
			res = {
				unattachOther: {
					count: translateCostCount(t.get('count'), interner, `${ctx}.count`),
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					from_self: Boolean(t.get<boolean>('fromSelf'))
				}
			};
			break;
		case 'rollDie':
			res = { rollDie: { sides: t.get<number>('sides')! } };
			break;
		case 'chooseNumberBetween':
			res = { chooseNumberBetween: { min: t.get<number>('min')!, max: t.get<number>('max')! } };
			break;
		case 'chooseFromKeywordList':
			res = {
				chooseFromKeywordList: {
					keywords: (t.get<string[]>('keywords') ?? []).map((kw) => interner.keyword(kw))
				}
			};
			break;
		case 'exileFromGraveyardAndPayManaCost': {
			const f = t.get('filter');
			res = {
				exileFromGraveyardAndPayManaCost: {
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'payManaPerCounter': {
			const ofVal = t.get<string>('of');
			if (ofVal !== undefined && ofVal !== 'self') {
				throw new Error(`Unexpected payManaPerCounter.of "${ofVal}" at ${ctx}`);
			}
			res = {
				payManaPerCounter: {
					per_mana: translateManaCost(t.get<string>('perMana')),
					counter: interner.counter(t.get<string>('counter')!)
				}
			};
			break;
		}
		case 'repeatableOptionalMana':
			res = { repeatableOptionalMana: { cost: translateManaCost(t.get<string>('cost')) } };
			break;
		default:
			throw new Error(`Unknown CostDef k="${k}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

// ---- Ref & PlayerRef ------------------------------------------------------------------------

function translateRef(raw: any, ctx: string): any {
	if (raw === 'self') return 'selfObj';
	if (raw === 'attachedTo') return 'attachedTo';
	if (raw === 'affected') return 'affected';
	if (raw === 'eventObject') return 'eventObject';
	if (raw === 'linkedExile') return 'linkedExile';

	const t = track(raw, ctx);
	const k = t.get<string>('k')!;
	let res: any;
	switch (k) {
		case 'self':
			res = 'selfObj';
			break;
		case 'attachedTo':
		case 'eventObject':
		case 'affected':
		case 'linkedExile':
			res = k;
			break;
		case 'target':
			res = { target: { index: t.get<number>('index') ?? 0 } };
			break;
		case 'binding':
			res = { binding: { name: t.get<string>('name')! } };
			break;
		default:
			throw new Error(`Unknown Ref k="${k}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

function translatePlayerRef(raw: any, interner: Interner, ctx: string): any {
	if (raw === 'you') return 'you';
	const t = track(raw, ctx);
	const k = t.get<string>('k')!;
	let res: any;
	switch (k) {
		case 'you':
		case 'activePlayer':
		case 'eventPlayer':
		case 'defendingPlayer':
		case 'chosenOpponent':
		case 'eachLoopPlayer':
		case 'playerToYourRight':
			res = k;
			break;
		case 'controllerOf':
			res = { controllerOf: { of: translateRef(t.get('of'), `${ctx}.of`) } };
			break;
		case 'ownerOf':
			res = { ownerOf: { of: translateRef(t.get('of'), `${ctx}.of`) } };
			break;
		case 'target':
			res = { target: { index: t.get<number>('index') ?? 0 } };
			break;
		case 'controllerOrControllerOfPlaneswalker':
			res = { controllerOrControllerOfPlaneswalker: { target_index: t.get<number>('targetIndex') ?? 0 } };
			break;
		default:
			throw new Error(`Unknown PlayerRef k="${k}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

// ---- Amount ---------------------------------------------------------------------------------

function translateAmount(raw: any, interner: Interner, ctx: string): any {
	if (typeof raw === 'number') {
		return { const: { n: raw } };
	}
	const t = track(raw, ctx);
	const k = t.get<string>('k')!;
	let res: any;
	switch (k) {
		case 'const':
			res = { const: { n: t.get<number>('n')! } };
			break;
		case 'x':
		case 'anyNumber':
		case 'eventAmount':
		case 'commanderCastCount':
		case 'stormCount':
		case 'gravestormCount':
		case 'countersRemovedThisWay':
		case 'tappedCostPower':
		case 'colorsOfManaSpentToCast':
		case 'manaSpentToCast':
		case 'lastRollResult':
		case 'coinHeadsCount':
		case 'devouredCount':
		case 'opponentCount':
		case 'excessDamage':
		case 'lastEffectAmount':
		case 'targetsBeyondFirst':
		case 'opponentsWithLifeLessThanHalfStarting':
		case 'opponentsLifeLostThisTurn':
		case 'cardsDiscardedThisTurn':
		case 'damageDealtToOpponentsThisTurn':
		case 'playersLostLifeThisTurnCount':
		case 'sacrificedPermsThisTurn':
		case 'greatestOpponentCardsDrawnThisTurn':
		case 'distinctColorsAmongControlled':
		case 'distinctPowersControlled':
		case 'targetsTotalManaValue':
			res = k;
			break;
		case 'colorsManaSpentToCast':
			res = 'colorsOfManaSpentToCast';
			break;
		case 'count':
			res = { count: { of: translateObjectFilter(t.get('of'), interner, `${ctx}.of`) } };
			break;
		case 'stat':
			res = {
				stat: {
					of: translateRef(t.get('of'), `${ctx}.of`),
					stat: t.get<string>('stat')!,
					lki: Boolean(t.get<boolean>('lki'))
				}
			};
			break;
		case 'devotion': {
			const p = t.get('player');
			res = {
				devotion: {
					colors: colorMask(t.get('colors'), `${ctx}.colors`),
					player: p !== undefined ? translatePlayerRef(p, interner, `${ctx}.player`) : null
				}
			};
			break;
		}
		case 'resultCount':
			res = { resultCount: { of: t.get<string>('of') ?? null } };
			break;
		case 'cardsIn':
			res = {
				cardsIn: {
					zone: t.get<string>('zone')!,
					of: translatePlayerRef(t.get('of'), interner, `${ctx}.of`)
				}
			};
			break;
		case 'life':
			res = { life: { of: translatePlayerRef(t.get('of'), interner, `${ctx}.of`) } };
			break;
		case 'kickedCount':
			res = {
				kickedCount: {
					tag: t.get<string>('tag') ?? null,
					multiplier: t.get<number>('multiplier') ?? null
				}
			};
			break;
		case 'negate':
			res = { negate: { of: translateAmount(t.get('of'), interner, `${ctx}.of`) } };
			break;
		case 'sum':
		case 'min':
		case 'max':
			res = {
				[k]: {
					args: (t.get<any[]>('args') ?? []).map((a, i) => translateAmount(a, interner, `${ctx}.args[${i}]`))
				}
			};
			break;
		case 'mul':
			res = {
				mul: {
					factor: t.get<number>('factor')!,
					of: translateAmount(t.get('of'), interner, `${ctx}.of`)
				}
			};
			break;
		case 'half':
			res = {
				half: {
					of: translateAmount(t.get('of'), interner, `${ctx}.of`),
					round: t.get<string>('round')!
				}
			};
			break;
		case 'difference':
			res = {
				difference: {
					left: translateAmount(t.get('left'), interner, `${ctx}.left`),
					right: translateAmount(t.get('right'), interner, `${ctx}.right`)
				}
			};
			break;
		case 'conditional':
			res = {
				conditional: {
					condition: translateCondition(t.get('condition'), interner, `${ctx}.condition`),
					then_amt: translateAmount(t.get('then'), interner, `${ctx}.then`),
					else_amt: translateAmount(t.get('else'), interner, `${ctx}.else`)
				}
			};
			break;
		case 'energyCount':
			res = { energyCount: { player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`) } };
			break;
		case 'playerCounters':
			res = {
				playerCounters: {
					counter: t.get<string>('counter')!,
					player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`),
					players: t.get<string>('players') ?? null
				}
			};
			break;
		case 'playerCounterDifference':
			res = {
				playerCounterDifference: {
					player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`),
					counter: t.get<string>('counter')!,
					target: t.get<number>('target')!
				}
			};
			break;
		case 'countersOn':
			res = {
				countersOn: {
					counter: translateCounterTarget(t.get<string>('counter')!, interner),
					of: translateRef(t.get('of'), `${ctx}.of`)
				}
			};
			break;
		case 'lkiCounterCount':
			res = { lkiCounterCount: { counter: translateCounterTarget(t.get<string>('counter')!, interner) } };
			break;
		case 'lkiTotalCounters':
			res = { lkiTotalCounters: { of: translateRef(t.get('of'), `${ctx}.of`) } };
			break;
		case 'distinctCounterKindsOn':
			res = { distinctCounterKindsOn: { of: translateRef(t.get('of'), `${ctx}.of`) } };
			break;
		case 'totalCountersAmong':
			res = { totalCountersAmong: { filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`) } };
			break;
		case 'countersAmong':
			res = {
				countersAmong: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					counter: interner.counter(t.get<string>('counter')!)
				}
			};
			break;
		case 'countersAmongControlled':
			res = {
				countersAmongControlled: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`)
				}
			};
			break;
		case 'distinctCardTypesInZone':
			res = {
				distinctCardTypesInZone: {
					zone: t.get<string>('zone')!,
					whose: t.get<string>('whose')!
				}
			};
			break;
		case 'domain':
		case 'partyCount':
		case 'unlockedDoorsCount':
		case 'dungeonsCompleted':
		case 'playerSpeed':
			res = { [k]: { player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`) } };
			break;
		case 'attachmentsOn': {
			const f = t.get('filter');
			const targetRaw = t.get<string>('target')!;
			res = {
				attachmentsOn: {
					target: targetRaw === 'self' ? 'selfObj' : targetRaw,
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'colorsAmongPermanents': {
			const f = t.get('filter');
			res = {
				colorsAmongPermanents: {
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null,
					player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`)
				}
			};
			break;
		}
		case 'greatestStatAmong':
		case 'leastStatAmong':
		case 'totalStatAmong':
			res = {
				[k]: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					stat: t.get<string>('stat')!
				}
			};
			break;
		case 'totalStatOf':
			res = {
				totalStatAmong: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					stat: t.get<string>('stat')!
				}
			};
			break;
		case 'greatestStatAmongControlledAsCast':
			res = {
				greatestStatAmongControlledAsCast: {
					stat: t.get<string>('stat')!,
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`)
				}
			};
			break;
		case 'greatestBaseToughnessControlled': {
			const f = t.get('filter');
			res = {
				greatestBaseToughnessControlled: {
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'greatestControlledCount':
			res = { greatestControlledCount: { filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`) } };
			break;
		case 'colorsOfObject': {
			const ofRaw = t.get<string>('of')!;
			res = { colorsOfObject: { of: ofRaw === 'self' ? 'selfObj' : ofRaw } };
			break;
		}
		case 'distinctNamesCount':
			res = { distinctNamesCount: { of: translateObjectFilter(t.get('of'), interner, `${ctx}.of`) } };
			break;
		case 'sacrificedCostStat':
			res = { sacrificedCostStat: { stat: t.get<string>('stat')! } };
			break;
		case 'revealedCostStat':
			res = { revealedCostStat: { stat: t.get<string>('stat')! } };
			break;
		case 'totalManaValueOfTargetSpec':
			res = { totalManaValueOfTargetSpec: { index: t.get<number>('index')! } };
			break;
		case 'chosenPlayerZoneCount': {
			const f = t.get('filter');
			res = {
				chosenPlayerZoneCount: {
					zone: t.get<string>('zone')!,
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'countedThisWay':
			res = { countedThisWay: { kind: t.get<string>('kind')! } };
			break;
		case 'creaturesDiedThisTurn':
		case 'nontokenCreaturesDiedThisTurn':
			res = { [k]: { controller: t.get<string>('controller') ?? null } };
			break;
		case 'spellsCastThisTurnCount': {
			const f = t.get('filter');
			res = {
				spellsCastThisTurnCount: {
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null,
					who: t.get<string>('who') ?? null
				}
			};
			break;
		}
		case 'opponentsControllingMoreCount':
		case 'opponentsControllingFilterCount':
			res = { [k]: { filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`) } };
			break;
		case 'opponentsWithHandMaxCount':
			res = { opponentsWithHandMaxCount: { max: t.get<number>('max')! } };
			break;
		case 'opponentsDealtCombatDamageBySelfOrSubtypeThisTurn':
			res = {
				opponentsDealtCombatDamageBySelfOrSubtypeThisTurn: {
					subtype: interner.subtype(t.get<string>('subtype')!)
				}
			};
			break;
		case 'attackingCountToPlayer':
			res = { attackingCountToPlayer: { player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`) } };
			break;
		case 'fractionalLifeLoss':
			res = {
				fractionalLifeLoss: {
					player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`),
					denominator: t.get<number>('denominator')!,
					round: t.get<string>('round')!
				}
			};
			break;
		case 'handSizeDifference': {
			const tp = t.get('targetPlayer');
			res = {
				handSizeDifference: {
					target_player: tp !== undefined ? translatePlayerRef(tp, interner, `${ctx}.targetPlayer`) : null,
					cap: t.get<number>('cap') ?? null
				}
			};
			break;
		}
		case 'tokensCreatedThisTurn':
		case 'cardsPutIntoGraveyardFromHandOrLibraryThisTurn':
		case 'ringBearerPower':
		case 'unspentManaTotal': {
			const p = t.get('player');
			res = { [k]: { player: p !== undefined ? translatePlayerRef(p, interner, `${ctx}.player`) : null } };
			break;
		}
		case 'damageDealtToSelfByPlayerThisTurn':
			res = { damageDealtToSelfByPlayerThisTurn: { player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`) } };
			break;
		case 'exiledCardsSharingTypeCount':
			res = { exiledCardsSharingTypeCount: { owner: t.get<string>('owner') ?? null } };
			break;
		case 'timesAttackedThisTurn': {
			const ofVal = t.get('of');
			res = { timesAttackedThisTurn: { of: ofVal !== undefined ? translateRef(ofVal, `${ctx}.of`) : null } };
			break;
		}
		case 'p20bCostPaidCount':
			res = { costPaidCount: { kind: t.get<string>('kind')! } };
			break;
		case 'p17bMetric': {
			const metric = t.get<string>('metric')!;
			const f = t.get('filter');
			const ctr = t.get<string>('counter');
			switch (metric) {
				case 'distinctManaValuesInGraveyard':
					res = {
						distinctManaValuesInGraveyard: {
							filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
						}
					};
					break;
				case 'distinctNamesControlled':
					res = {
						distinctNamesControlled: {
							filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
						}
					};
					break;
				case 'distinctCreatureTypesControlled':
				case 'distinctLandNamesControlled':
				case 'lifeGainedThisTurn':
				case 'startingLifeDifference':
				case 'creaturesAttackedWithThisTurn':
				case 'creaturesAttackedTotalThisTurn':
				case 'opponentsDealtDamageThisTurn':
				case 'commanderColorIdentityCount':
				case 'landsOpponentControlsProducingColorless':
				case 'sameNameInGraveyardAsSpell':
				case 'targetsCount':
				case 'targetColorsCount':
				case 'targetPower':
					res = metric;
					break;
				case 'targetsMatchingCount':
					res = { targetsMatchingCount: { filter: translateObjectFilter(f, interner, `${ctx}.filter`) } };
					break;
				case 'targetCounterCount':
					res = { targetCounterCount: { counter: ctr !== undefined ? translateCounterTarget(ctr, interner) : null } };
					break;
				case 'countersAmongPlayersAndPermanents':
					res = {
						countersAmongPlayersAndPermanents: {
							counter: ctr !== undefined ? translateCounterTarget(ctr, interner) : null
						}
					};
					break;
				case 'exiledCostCardCount':
					res = { costPaidCount: { kind: 'exiled' } };
					break;
				case 'sacrificedCostPermCount':
					res = { costPaidCount: { kind: 'sacrificed' } };
					break;
				case 'removedCostCounterCount':
					res = { costPaidCount: { kind: 'removedCounters' } };
					break;
				default:
					throw new Error(`Unknown p17bMetric "${metric}" at ${ctx}`);
			}
			break;
		}
		default:
			throw new Error(`Unknown Amount k="${k}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

// ---- Condition ------------------------------------------------------------------------------

function translateCondition(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const k = t.get<string>('k')!;
	let res: any;
	switch (k) {
		case 'compare':
			res = {
				compare: {
					left: translateAmount(t.get('left'), interner, `${ctx}.left`),
					op: normalizeOp(t.get<string>('op')!, `${ctx}.op`),
					right: translateAmount(t.get('right'), interner, `${ctx}.right`)
				}
			};
			break;
		case 'and':
		case 'or':
			res = {
				[k]: {
					of: (t.get<any[]>('of') ?? []).map((c, i) => translateCondition(c, interner, `${ctx}.of[${i}]`))
				}
			};
			break;
		case 'not':
			res = { not: { of: translateCondition(t.get('of'), interner, `${ctx}.of`) } };
			break;
		case 'graveyardAbove':
			res = {
				graveyardAbove: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					count: t.get<number>('count')!
				}
			};
			break;
		case 'isTurnOf':
			res = { isTurnOf: { player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`) } };
			break;
		case 'isYourTurn':
		case 'notYourTurn':
		case 'notStartingPlayer':
		case 'notSpellControllerTurn':
		case 'notEventPlayerTurn':
		case 'isYourMainPhase':
		case 'controlCommander':
		case 'evoked':
		case 'escaped':
		case 'foretold':
		case 'blitzed':
		case 'saddled':
		case 'exertedThisTurn':
		case 'monstrous':
		case 'giftPromised':
		case 'tributePaid':
		case 'isPaired':
		case 'hasEnduringStory':
		case 'isHarnessed':
		case 'isSuspended':
		case 'isRenowned':
		case 'selfPrepared':
		case 'isImpending':
		case 'isDay':
		case 'isNight':
		case 'hasCompletedDungeon':
		case 'hasInitiative':
		case 'hasCitysBlessing':
		case 'hasMaxSpeed':
		case 'evolveCompare':
		case 'creatureDiedThisTurn':
		case 'creatureDiedUnderYourControlThisTurn':
		case 'attackedThisTurn':
		case 'attackedWithCommanderThisTurn':
		case 'permanentLeftBattlefieldThisTurn':
		case 'opponentGainedLifeThisTurn':
		case 'yourTeamGainedLifeThisTurn':
		case 'cameUnderControlSinceLastUpkeep':
		case 'ninjutsuWindow':
		case 'opponentLostLifeThisTurn':
		case 'youLostLifeThisTurn':
		case 'playerLostLifeLastTurn':
		case 'descendedThisTurn':
		case 'treasureManaSpentToCast':
		case 'manaSpentGreaterThanSelfPower':
		case 'moreCardsInHandThanEachOpponent':
		case 'youHaveMostLife':
		case 'yourLifeLessThanStarting':
		case 'caseSolved':
		case 'caseUnsolved':
		case 'boastAttackedThisTurn':
		case 'trainingGreaterAttacker':
		case 'dethroneMostLife':
		case 'voidThisTurn':
		case 'firstCombatPhaseOfTurn':
		case 'cardLeftYourGraveyardThisTurn':
		case 'committedCrimeThisTurn':
		case 'controlledByOtherThanOwner':
		case 'youWereAttackedThisCombat':
		case 'noSpellCastFromHandThisTurn':
		case 'noSpellCastThisTurn':
		case 'choseOtherRingBearer':
		case 'notBeingDeclaredAsAttacker':
		case 'selfDealtDamageToOpponentThisTurn':
		case 'eventObjectEnteredThisTurn':
		case 'selfEnteredThisTurn':
		case 'youDiscardedThisTurn':
		case 'spellWasBargained':
		case 'opponentSearchedLibraryThisTurn':
		case 'yourCreatureSpellCounteredByOpponentThisTurn':
		case 'yourNoncreatureDestroyedByOpponentThisTurn':
		case 'eventAbilityIsNotMana':
		case 'eventAbilityLifePaid':
		case 'eventSpellWasKicked':
		case 'eventSpellNoColoredManaSpent':
		case 'eventSpellManaSpentLessThanMv':
		case 'eventEnteredOrCastFromGraveyardAny':
		case 'eventObjectPowerOrToughnessGreaterThanSelf':
		case 'eventWasAttachedEnchantedOrEquipped':
		case 'eventDamagedTargetDealtExcessDamageThisTurn':
		case 'eventAttackingPlayerWithMostLife':
		case 'eventAttackerHasAnotherUnattackedOpponent':
		case 'eventSharesCardTypeWithLinkedExile':
		case 'eventObjectGreatestPowerAmongAll':
		case 'noCreaturesAttackedThisTurn':
		case 'castCreatureAndNoncreatureThisTurn':
		case 'selfAttackedThisCombat':
		case 'selfDidntAttackThisTurn':
		case 'selfHaventAddedManaThisTurn':
		case 'counterPutOnSelfThisTurn':
		case 'playerHadAnotherLandEnterThisTurn':
		case 'hasCardsExiledWithSelf':
		case 'noSameNameControlledOrInGraveyard':
		case 'didntActivateLoyaltyThisTurn':
		case 'notPutOntoBattlefieldByThisAbility':
		case 'anyAttackedPlayerWithMostLife':
		case 'playerDidntDiscardNonlandThisWay':
		case 'playerDiscardedHandThisWay':
		case 'createdTokenThisTurn':
		case 'playedLandThisTurn':
		case 'creatureCardMilledThisWay':
		case 'landCardMilledThisWay':
		case 'discardedNonlandThisWay':
		case 'discardedCreatureThisWay':
		case 'discardedNoncreatureThisWay':
		case 'notDrawnCardsThisWay':
		case 'didRevealThisWay':
		case 'wonClashThisWay':
		case 'sacrificedNonlandThisWay':
		case 'didntPutOntoBattlefieldThisWay':
		case 'castTriggerCreatureSpell':
		case 'controlAttackingLegendary':
		case 'allPlayersCantCastCheck':
		case 'selfRemovedFromCombatOrAttached':
		case 'didLastOptionalStep':
		case 'sourceExiledThisWay':
			res = k;
			break;
		case 'maxSpeed':
			res = 'hasMaxSpeed';
			break;
		case 'citysBlessing':
			res = 'hasCitysBlessing';
			break;
		case 'isFirstCombatPhaseOfTurn':
			res = 'firstCombatPhaseOfTurn';
			break;
		case 'additionalCostPaidThisSpell':
			res = { additionalCostPaid: { mana_cost: null } };
			break;
		case 'spellCastFromHand':
			res = { spellCastFromZone: { zone: 'hand' } };
			break;
		case 'spellCastFromGraveyard':
			res = { spellCastFromZone: { zone: 'graveyard' } };
			break;
		case 'spellCastFromExile':
			res = { spellCastFromZone: { zone: 'exile' } };
			break;
		case 'kicked':
			res = { kicked: { tag: t.get<string>('tag') ?? null, min_count: t.get<number>('minCount') ?? null } };
			break;
		case 'isMonarch': {
			const p = t.get('player');
			res = {
				isMonarch: {
					player: p !== undefined ? translatePlayerRef(p, interner, `${ctx}.player`) : null,
					relation: t.get<string>('relation') ?? null
				}
			};
			break;
		}
		case 'matchesFilter': {
			const tgt = t.get('target');
			res = {
				matchesFilter: {
					target: tgt !== undefined ? translateRef(tgt, `${ctx}.target`) : null,
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					any: Boolean(t.get<boolean>('any'))
				}
			};
			break;
		}
		case 'controlsFilter':
		case 'noMatchingCardsInHand':
		case 'onlyNamedOrNoMatchingInHand':
		case 'abilityTargetsFilter':
		case 'eventObjectMatchedLki':
		case 'eventPlayerControlsMoreThanYou':
		case 'eventPlayerControlsMoreThanEachOther':
		case 'eventSpellMatchesFilter':
		case 'eventObjectMatchesOrSubtype':
		case 'youControlGreatestManaValueFilter':
		case 'yourTeamControlsOtherFilter':
		case 'returnedFilterToHandThisWay':
			res = { [k]: { filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`) } };
			break;
		case 'playerControlsFilter':
			res = {
				playerControlsFilter: {
					player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`),
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`)
				}
			};
			break;
		case 'objectState': {
			const ofRaw = t.get<string>('of')!;
			const f = t.get('filter');
			res = {
				objectState: {
					of: ofRaw === 'self' ? 'selfObj' : ofRaw,
					tapped: t.get<boolean>('tapped') ?? null,
					attacking: t.get<boolean>('attacking') ?? null,
					blocking: t.get<boolean>('blocking') ?? null,
					monstrous: t.get<boolean>('monstrous') ?? null,
					saddled: t.get<boolean>('saddled') ?? null,
					equipped: t.get<boolean>('equipped') ?? null,
					enchanted: t.get<boolean>('enchanted') ?? null,
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'attachedPermanentMatches':
			res = {
				attachedPermanentMatches: {
					colors: colorMask(t.get('colors'), `${ctx}.colors`),
					untapped: t.get<boolean>('untapped') ?? null
				}
			};
			break;
		case 'gainedLifeThisTurn': {
			const m = t.get('min');
			res = { gainedLifeThisTurn: { min: m !== undefined ? translateAmount(m, interner, `${ctx}.min`) : null } };
			break;
		}
		case 'wasCast':
			res = { wasCast: { from_hand: Boolean(t.get<boolean>('fromHand')) } };
			break;
		case 'opponentCount':
		case 'anyPlayerLife':
		case 'eventPlayerHandCount':
			res = {
				[k]: {
					op: normalizeOp(t.get<string>('op')!, `${ctx}.op`),
					count: t.get<number>('count')!
				}
			};
			break;
		case 'anyOpponentMetric':
			res = {
				anyOpponentMetric: {
					metric: t.get<string>('metric')!,
					op: normalizeOp(t.get<string>('op')!, `${ctx}.op`),
					count: t.get<number>('count')!
				}
			};
			break;
		case 'distinctControlledCreaturePowers':
			res = { distinctControlledCreaturePowers: { count: t.get<number>('count')! } };
			break;
		case 'lkiHasNoCounter':
			res = { lkiHasNoCounter: { counter: interner.counter(t.get<string>('counter')!) } };
			break;
		case 'hadCounterOnIt':
			res = { hadCounterOnIt: { counter: translateCounterTarget(t.get<string>('counter')!, interner) } };
			break;
		case 'lkiToughnessLessThan':
			res = { lkiToughnessLessThan: { max: t.get<number>('max')! } };
			break;
		case 'playerLostLifeThisTurn':
		case 'wasDealtCombatDamageBySelfNameThisGame':
			res = { [k]: { player: translatePlayerRef(t.get('player'), interner, `${ctx}.player`) } };
			break;
		case 'playerLostLifeAtLeastThisTurn':
			res = {
				playerLostLifeAtLeastThisTurn: {
					min: t.get<number>('min')!,
					opponent_only: Boolean(t.get<boolean>('opponentOnly'))
				}
			};
			break;
		case 'manaColorSpentToCast':
			res = {
				manaColorSpentToCast: {
					color: t.get<string>('color') ?? null,
					min_total: t.get<number>('minTotal') ?? null
				}
			};
			break;
		case 'sameColorManaSpentAtLeast':
			res = {
				sameColorManaSpentAtLeast: {
					min: t.get<number>('min')!,
					color: t.get<string>('color') ?? null
				}
			};
			break;
		case 'opponentComparison':
			res = { opponentComparison: { metric: t.get<string>('metric')! } };
			break;
		case 'opponentHasMoreCardsInHandThan':
			res = { opponentHasMoreCardsInHandThan: { who: translatePlayerRef(t.get('who'), interner, `${ctx}.who`) } };
			break;
		case 'lifeAtLeastAboveStarting':
			res = { lifeAtLeastAboveStarting: { delta: t.get<number>('delta')! } };
			break;
		case 'lifeCompareHalfStarting':
			res = {
				lifeCompareHalfStarting: {
					who: t.get<string>('who')!,
					op: normalizeOp(t.get<string>('op')!, `${ctx}.op`)
				}
			};
			break;
		case 'classLevelIs':
		case 'classLevelAtLeast':
			res = { [k]: { level: t.get<number>('level')! } };
			break;
		case 'exhaustUnused':
			res = { exhaustUnused: { ability_id: t.get<string>('abilityId')! } };
			break;
		case 'creaturesAttackedCountThisTurn':
		case 'totalPowerControlled':
		case 'colorsAmongControlledPermanents':
		case 'sourcesDealtDamageThisTurn':
		case 'opponentPoisonAtLeast':
		case 'nonlandEnteredThisTurn':
		case 'cardsDrawnThisTurnAtLeast':
		case 'attackingTotalPowerAtLeast':
		case 'damageDealtToSelfThisTurnAtLeast':
		case 'distinctManaValuesInGraveyardAtLeast':
		case 'anyGraveyardAtLeast':
		case 'abilityActivatedCountThisTurn':
		case 'enchantedCreaturePowerAtLeast':
		case 'playersLostGameAtLeast':
		case 'sameNameLandsControlledAtLeast':
		case 'distinctCardTypesAmongSacrificedAtLeast':
		case 'exiledCountAtLeast':
		case 'ringBearerAndTemptedAtLeast':
			res = { [k]: { min: t.get<number>('min')! } };
			break;
		case 'cardsPutIntoGraveyardFromAnywhereThisTurn': {
			const f = t.get('filter');
			res = {
				cardsPutIntoGraveyardFromAnywhereThisTurn: {
					min: t.get<number>('min')!,
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null,
					whose: t.get<string>('whose') ?? null
				}
			};
			break;
		}
		case 'spellsCastThisTurnCount': {
			const f = t.get('filter');
			res = {
				spellsCastThisTurnAtLeast: {
					min: t.get<number>('min')!,
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'selfInZone':
			res = { selfInZone: { zone: t.get<string>('zone')! } };
			break;
		case 'spellsCastLastTurn':
			res = { spellsCastLastTurn: { mode: t.get<string>('mode')!, count: t.get<number>('count')! } };
			break;
		case 'nthMatchingSpellThisTurn': {
			const f = t.get('filter');
			res = {
				nthMatchingSpellThisTurn: {
					ordinal: t.get<number>('ordinal')!,
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'enteredWithXAtLeast':
			res = { enteredWithXAtLeast: { n: t.get<number>('n')! } };
			break;
		case 'anchorWordChosen':
			res = { anchorWordChosen: { word: t.get<string>('word')! } };
			break;
		case 'diedThisWay': {
			const r = t.get('ref');
			res = { diedThisWay: { of: r !== undefined ? translateRef(r, `${ctx}.ref`) : null } };
			break;
		}
		case 'mostCommonColorAmongPermanents':
			res = {
				mostCommonColorAmongPermanents: {
					color: t.get<string>('color')!,
					allow_tie: Boolean(t.get<boolean>('allowTie'))
				}
			};
			break;
		case 'enteredUnderYourControlThisTurn':
		case 'enteredUnderYourControlThisTurnCount':
		case 'enteredBattlefieldUnderYourControlThisTurn':
			res = {
				enteredUnderYourControlThisTurn: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					min: t.get<number>('min') ?? null
				}
			};
			break;
		case 'paidAltCost':
			res = { paidNamedAltCost: { kind: t.get<string>('kind')! } };
			break;
		case 'controlledTargetAtResolution':
			res = { controlledTargetAtResolution: { target_index: t.get<number>('targetIndex')! } };
			break;
		case 'isAttackingAlone': {
			const ofRaw = t.get<string>('of')!;
			res = { isAttackingAlone: { of: ofRaw === 'self' ? 'selfObj' : ofRaw } };
			break;
		}
		case 'hasntDealtDamageYet': {
			const ofRaw = t.get<string>('of') ?? 'self';
			res = { hasntDealtDamageYet: { of: ofRaw === 'self' ? 'selfObj' : ofRaw } };
			break;
		}
		case 'yourTurnsTakenAtLeast':
			res = {
				yourTurnsTakenAtLeast: {
					min: t.get<number>('min')!,
					only_during_your_turn: Boolean(t.get<boolean>('onlyDuringYourTurn'))
				}
			};
			break;
		case 'discardedCardThisTurn':
			res = { discardedCardThisTurn: { who: t.get<string>('who')! } };
			break;
		case 'eventSpellHasKeyword':
			res = { eventSpellHasKeyword: { keyword: t.get<string>('keyword')! } };
			break;
		case 'eventEnteredOrCastFromZone':
			res = { eventEnteredOrCastFromZone: { zone: t.get<string>('zone')! } };
			break;
		case 'eventObjectWasNotSubtype':
			res = { eventObjectWasNotSubtype: { subtype: interner.subtype(t.get<string>('subtype')!) } };
			break;
		case 'eventCrewCountEquals':
			res = { eventCrewCountEquals: { count: t.get<number>('count')! } };
			break;
		case 'eventDamageDealtBySubtype':
			res = { eventDamageDealtBySubtype: { subtype: interner.subtype(t.get<string>('subtype')!) } };
			break;
		case 'eventMinAttackersToYouOrPlaneswalkers':
			res = { eventMinAttackersToYouOrPlaneswalkers: { min: t.get<number>('min')! } };
			break;
		case 'putCounterOnCreatureThisTurn':
			res = { putCounterOnCreatureThisTurn: { who: t.get<string>('who')! } };
			break;
		case 'sacrificedFilterThisTurn':
			res = {
				sacrificedFilterThisTurn: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					min: t.get<number>('min')!,
					who: t.get<string>('who')!
				}
			};
			break;
		case 'allLandsAreSubtype':
			res = { allLandsAreSubtype: { subtype: interner.subtype(t.get<string>('subtype')!) } };
			break;
		case 'zoneChangeFromToThisTurn': {
			const fromRaw = t.get<string>('from');
			res = {
				zoneChangeFromToThisTurn: {
					from: fromRaw && fromRaw !== 'any' ? fromRaw : null,
					to: t.get<string>('to')!,
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					min: t.get<number>('min')!
				}
			};
			break;
		}
		case 'countersAmongFilterAtLeast':
			res = {
				countersAmongFilterAtLeast: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					min: t.get<number>('min')!
				}
			};
			break;
		case 'sourceHasCounter':
			res = {
				sourceHasCounter: {
					counter: interner.counter(t.get<string>('counter')!),
					min: t.get<number>('min') ?? null
				}
			};
			break;
		case 'playerHasFewerHandThan': {
			const tp = t.get('targetPlayer');
			res = {
				playerHasFewerHandThan: {
					target_player: tp !== undefined ? translatePlayerRef(tp, interner, `${ctx}.targetPlayer`) : null,
					max: t.get<number>('max') ?? null
				}
			};
			break;
		}
		case 'playerHasFewerCountersThan':
		case 'targetHasFewerCountersThan':
			res = {
				[k]: {
					counter: t.get<string>('counter')!,
					max: t.get<number>('max')!
				}
			};
			break;
		case 'firstSpellThisTurnWithManaFrom':
			res = { firstSpellThisTurnWithManaFrom: { mana_source: t.get<string>('manaSource')! } };
			break;
		case 'p17bCondition': {
			const kind = t.get<string>('kind')!;
			const f = t.get('filter');
			const n = t.get<number>('n');
			const op = t.get<string>('op');
			const mc = t.get<string>('manaCost');
			switch (kind) {
				case 'notStartingPlayer':
				case 'notYourTurn':
				case 'notSpellControllerTurn':
				case 'opponentGainedLifeThisTurn':
				case 'spellWasBargained':
					res = kind;
					break;
				case 'opponentCastSpellsAtLeast':
					res = {
						opponentCastSpellsAtLeast: {
							n: n!,
							filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
						}
					};
					break;
				case 'opponentControlsAtLeastNMore':
					res = {
						opponentControlsAtLeastNMore: {
							filter: translateObjectFilter(f, interner, `${ctx}.filter`),
							n: n!
						}
					};
					break;
				case 'attackingCount':
					res = {
						attackingCount: {
							op: normalizeOp(op!, `${ctx}.op`),
							n: n!,
							filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
						}
					};
					break;
				case 'attackingYouCount':
					res = {
						attackingYouCount: {
							op: normalizeOp(op!, `${ctx}.op`),
							n: n!
						}
					};
					break;
				case 'noMatchingCardsInHand':
				case 'onlyNamedOrNoMatchingInHand':
				case 'abilityTargetsFilter':
					res = { [kind]: { filter: translateObjectFilter(f, interner, `${ctx}.filter`) } };
					break;
				case 'targetsStackSpell':
					res = {
						targetsStackSpell: {
							filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
						}
					};
					break;
				case 'altCostPaid':
				case 'additionalCostPaid':
					res = { [kind]: { mana_cost: mc ?? null } };
					break;
				default:
					throw new Error(`Unknown p17bCondition kind="${kind}" at ${ctx}`);
			}
			break;
		}
		case 'p20bCondition': {
			const kind = t.get<string>('kind')!;
			const f = t.get('filter');
			const min = t.get<number>('min');
			const mc = t.get<string>('manaCost');
			switch (kind) {
				case 'opponentHadPermEnteredThisTurn':
					res = {
						opponentHadPermEnteredThisTurn: {
							filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null,
							min: min ?? 1
						}
					};
					break;
				case 'opponentCastSpellThisTurn':
					res = {
						opponentCastSpellsAtLeast: {
							n: min ?? 1,
							filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
						}
					};
					break;
				case 'opponentDrewCardsAtLeastThisTurn':
				case 'dealtDamageByCreaturesAtLeastThisTurn':
					res = { [kind]: { min: min! } };
					break;
				case 'opponentCardsPutIntoGraveyardAtLeastThisTurn':
					res = {
						opponentCardsPutIntoGraveyardAtLeastThisTurn: {
							min: min!,
							filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
						}
					};
					break;
				case 'opponentSearchedLibraryThisTurn':
				case 'yourCreatureSpellCounteredByOpponentThisTurn':
				case 'yourNoncreatureDestroyedByOpponentThisTurn':
					res = kind;
					break;
				case 'altCostPaid':
				case 'additionalCostPaid':
					res = { [kind]: { mana_cost: mc ?? null } };
					break;
				default:
					throw new Error(`Unknown p20bCondition kind="${kind}" at ${ctx}`);
			}
			break;
		}
		default:
			throw new Error(`Unknown Condition k="${k}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

// ---- EventFilter, EventPattern, TriggerDef --------------------------------------------------

function translateEventKind(ev: string, isReplacement: boolean): string {
	if (isReplacement) {
		if (ev === 'draw') return 'drawReplacement';
		if (ev === 'damage') return 'damageReplacement';
		if (ev === 'lifeGain') return 'lifeGainReplacement';
		if (ev === 'proliferate') return 'proliferateReplacement';
	}
	return ev;
}

function translateTriggerSubject(raw: any, interner: Interner, ctx: string): any {
	if (raw === 'self') return 'selfObj';
	if (raw === 'attachedTo') return 'attachedTo';
	return { filter: { filter: translateObjectFilter(raw, interner, ctx) } };
}

function translateEventFilter(raw: any, eventKind: string, interner: Interner, ctx: string): any {
	if (!raw) {
		return {
			object: null,
			or_self: false,
			or_attached_to_self: false,
			or_commander: false,
			player: null,
			one_or_more: false,
			during_turn: null,
			during_step: null,
			during_combat: false,
			during_main_phase: false,
			first_time_each_turn: false,
			nth_this_turn: null,
			nth_event_this_turn: null,
			attached_filter: null,
			watched_bound_object: false,
			detail: null
		};
	}

	const t = track(raw, ctx);
	const objRaw = t.get('object');
	const object = objRaw !== undefined ? translateTriggerSubject(objRaw, interner, `${ctx}.object`) : null;
	const or_self = Boolean(t.get<boolean>('orSelf'));
	const or_attached_to_self = Boolean(t.get<boolean>('orAttachedToSelf'));
	const or_commander = Boolean(t.get<boolean>('orCommander'));
	const pRaw = t.get('player');
	const player = pRaw !== undefined ? translatePlayerFilter(pRaw, `${ctx}.player`) : null;
	const one_or_more = Boolean(t.get<boolean>('oneOrMore'));
	const during_turn = t.get<string>('duringTurn') ?? null;
	const during_step = t.get<string>('duringStep') ?? null;
	const during_combat = Boolean(t.get<boolean>('duringCombat'));
	const duringPhase = t.get<string>('duringPhase');
	if (duringPhase !== undefined && duringPhase !== 'main') {
		throw new Error(`Unexpected duringPhase "${duringPhase}" at ${ctx}`);
	}
	const during_main_phase = duringPhase === 'main';
	const first_time_each_turn = Boolean(t.get<boolean>('firstTimeEachTurn'));
	const nth_this_turn = t.get<number>('nthThisTurn') ?? null;
	const nth_event_this_turn = t.get<number>('nthEventThisTurn') ?? null;
	const afRaw = t.get('attachedFilter');
	const attached_filter = afRaw !== undefined ? translateObjectFilter(afRaw, interner, `${ctx}.attachedFilter`) : null;
	const watched_bound_object = Boolean(t.get<boolean>('watchedBoundObject'));

	let detail: any = null;
	switch (eventKind) {
		case 'zoneChange': {
			const fromSingle = t.get<string>('from');
			const fromMulti = t.get<string[]>('fromZones');
			const fromMask = zoneMask(fromSingle, `${ctx}.from`) | zoneMask(fromMulti, `${ctx}.fromZones`);
			const to = t.get<string>('to') ?? null;
			const from_anywhere = Boolean(t.get<boolean>('fromAnywhere'));
			const not_from_zone = t.get<string>('notFromZone') ?? null;
			const not_to_zone = t.get<string>('notToZone') ?? null;
			const enters_untapped = Boolean(t.get<boolean>('entersUntapped'));
			const dealt_damage_by_self_this_turn = Boolean(t.get<boolean>('dealtDamageBySelfThisTurn'));
			if (
				fromMask !== 0 ||
				to !== null ||
				from_anywhere ||
				not_from_zone !== null ||
				not_to_zone !== null ||
				enters_untapped ||
				dealt_damage_by_self_this_turn
			) {
				detail = {
					zoneChange: {
						from: fromMask,
						to,
						from_anywhere,
						not_from_zone,
						not_to_zone,
						enters_untapped,
						dealt_damage_by_self_this_turn
					}
				};
			}
			break;
		}
		case 'cast': {
			const or_copy = Boolean(t.get<boolean>('orCopy'));
			const targets_self = Boolean(t.get<boolean>('targetsSelf'));
			const targets_only_self = Boolean(t.get<boolean>('targetsOnlySelf'));
			const during_opponent_turn = Boolean(t.get<boolean>('duringOpponentTurn'));
			const cast_from_not_hand = Boolean(t.get<boolean>('castFromNotHand'));
			const cast_from_zone = t.get<string>('castFromZone') ?? null;
			const was_kicked = Boolean(t.get<boolean>('wasKicked'));
			const spell_ordinal = t.get<number>('spellOrdinal') ?? null;
			const shkRaw = t.get<string>('spellHasKeyword');
			const spell_has_keyword = shkRaw !== undefined ? interner.keyword(shkRaw) : null;
			const enchanted_player_casts = Boolean(t.get<boolean>('enchantedPlayerCasts'));
			if (
				or_copy ||
				targets_self ||
				targets_only_self ||
				during_opponent_turn ||
				cast_from_not_hand ||
				cast_from_zone !== null ||
				was_kicked ||
				spell_ordinal !== null ||
				spell_has_keyword !== null ||
				enchanted_player_casts
			) {
				detail = {
					cast: {
						or_copy,
						targets_self,
						targets_only_self,
						during_opponent_turn,
						cast_from_not_hand,
						cast_from_zone,
						was_kicked,
						spell_ordinal,
						spell_has_keyword,
						enchanted_player_casts
					}
				};
			}
			break;
		}
		case 'landPlayed': {
			const cast_from_not_hand = Boolean(t.get<boolean>('castFromNotHand'));
			const cast_from_zone = t.get<string>('castFromZone') ?? null;
			if (cast_from_not_hand || cast_from_zone !== null) {
				detail = { landPlayed: { cast_from_not_hand, cast_from_zone } };
			}
			break;
		}
		case 'attacks':
		case 'blocks':
		case 'becomesBlocked':
		case 'becomesBlockedBy':
		case 'blocksOrBecomesBlocked':
		case 'attackedAndUnblocked': {
			const alone = Boolean(t.get<boolean>('alone'));
			const saddled = Boolean(t.get<boolean>('saddled'));
			const min_attackers = t.get<number>('minAttackers') ?? null;
			const dethrone_most_life = Boolean(t.get<boolean>('dethroneMostLife'));
			const training_greater_attacker = Boolean(t.get<boolean>('trainingGreaterAttacker'));
			const baf = t.get('blockedAttackerFilter');
			const blocked_attacker_filter =
				baf !== undefined ? translateObjectFilter(baf, interner, `${ctx}.blockedAttackerFilter`) : null;
			const hostRaw = t.get('host');
			const host = hostRaw !== undefined ? translateObjectFilter(hostRaw, interner, `${ctx}.host`) : null;
			const without_flanking = Boolean(t.get<boolean>('withoutFlanking'));
			const attacked_target = t.get<string>('attackedTarget') ?? null;
			const caf = t.get('coAttackerFilter');
			const co_attacker_filter = caf !== undefined ? translateObjectFilter(caf, interner, `${ctx}.coAttackerFilter`) : null;
			const co_attacker_min = t.get<number>('coAttackerMin') ?? null;
			const per_attacked_player = Boolean(t.get<boolean>('perAttackedPlayer'));
			const awf = t.get('attackingWithFilter');
			const attacking_with_filter =
				awf !== undefined ? translateObjectFilter(awf, interner, `${ctx}.attackingWithFilter`) : null;
			const min_attacking_with_count = t.get<number>('minAttackingWithCount') ?? null;
			const attacking_total_power_min = t.get<number>('attackingTotalPowerMin') ?? null;
			const attack_enchanted_or_attacked_by_enchanted = Boolean(t.get<boolean>('attackEnchantedOrAttackedByEnchanted'));
			const attacking_unblocked = Boolean(t.get<boolean>('attackingUnblocked'));
			if (
				alone ||
				saddled ||
				min_attackers !== null ||
				dethrone_most_life ||
				training_greater_attacker ||
				blocked_attacker_filter !== null ||
				host !== null ||
				without_flanking ||
				attacked_target !== null ||
				co_attacker_filter !== null ||
				co_attacker_min !== null ||
				per_attacked_player ||
				attacking_with_filter !== null ||
				min_attacking_with_count !== null ||
				attacking_total_power_min !== null ||
				attack_enchanted_or_attacked_by_enchanted ||
				attacking_unblocked
			) {
				detail = {
					combat: {
						alone,
						saddled,
						min_attackers,
						dethrone_most_life,
						training_greater_attacker,
						blocked_attacker_filter,
						host,
						without_flanking,
						attacked_target,
						co_attacker_filter,
						co_attacker_min,
						per_attacked_player,
						attacking_with_filter,
						min_attacking_with_count,
						attacking_total_power_min,
						attack_enchanted_or_attacked_by_enchanted,
						attacking_unblocked
					}
				};
			}
			break;
		}
		case 'dealsDamage':
		case 'dealtDamage':
		case 'combatDamageBatchPlayer':
		case 'damageReplacement': {
			const combat = t.get<boolean>('combat') ?? null;
			const noncombat_only = Boolean(t.get<boolean>('noncombatOnly'));
			const damage_to = t.get<string>('damageTo') ?? null;
			const damage_target_kind = t.get<string>('damageTargetKind') ?? null;
			const dprRaw = t.get<string>('damagePlayerRelation');
			const damage_player_relation =
				dprRaw !== undefined ? translateRelativeControl(dprRaw, `${ctx}.damagePlayerRelation`) : null;
			const dpRaw = t.get<string>('damagedPlayer');
			const damaged_player = dpRaw !== undefined ? translateRelativeControl(dpRaw, `${ctx}.damagedPlayer`) : null;
			const dtfRaw = t.get('damageTargetFilter');
			const damage_target_filter =
				dtfRaw !== undefined ? translateObjectFilter(dtfRaw, interner, `${ctx}.damageTargetFilter`) : null;
			const damage_target_enchanted_player = Boolean(t.get<boolean>('damageTargetEnchantedPlayer'));
			const single_source_damage_min = t.get<number>('singleSourceDamageMin') ?? null;
			const cdbpRaw = t.get<string>('combatDamageBatchPlayer');
			const combat_damage_batch_player =
				cdbpRaw !== undefined ? translateRelativeControl(cdbpRaw, `${ctx}.combatDamageBatchPlayer`) : null;
			if (
				combat !== null ||
				noncombat_only ||
				damage_to !== null ||
				damage_target_kind !== null ||
				damage_player_relation !== null ||
				damaged_player !== null ||
				damage_target_filter !== null ||
				damage_target_enchanted_player ||
				single_source_damage_min !== null ||
				combat_damage_batch_player !== null
			) {
				detail = {
					damage: {
						combat,
						noncombat_only,
						damage_to,
						damage_target_kind,
						damage_player_relation,
						damaged_player,
						damage_target_filter,
						damage_target_enchanted_player,
						single_source_damage_min,
						combat_damage_batch_player
					}
				};
			}
			break;
		}
		case 'phaseBegin': {
			const phase = t.get<string>('phase') ?? null;
			const any_main_phase = Boolean(t.get<boolean>('anyMainPhase'));
			const enchanted_controller_upkeep = Boolean(t.get<boolean>('enchantedControllerUpkeep'));
			const enchanted_player_upkeep = Boolean(t.get<boolean>('enchantedPlayerUpkeep'));
			const enchanted_opponent_end_step = Boolean(t.get<boolean>('enchantedOpponentEndStep'));
			const phase_chosen_player = Boolean(t.get<boolean>('phaseChosenPlayer'));
			const turn_filter = t.get<string>('phaseTurnFilter') ?? null;
			if (
				phase !== null ||
				any_main_phase ||
				enchanted_controller_upkeep ||
				enchanted_player_upkeep ||
				enchanted_opponent_end_step ||
				phase_chosen_player ||
				turn_filter !== null
			) {
				detail = {
					phase: {
						phase,
						any_main_phase,
						enchanted_controller_upkeep,
						enchanted_player_upkeep,
						enchanted_opponent_end_step,
						phase_chosen_player,
						turn_filter
					}
				};
			}
			break;
		}
		case 'counterPlaced':
		case 'counterRemoved': {
			const ctrRaw = t.get<string>('counter');
			const counter = ctrRaw !== undefined ? interner.counter(ctrRaw) : null;
			const last_counter = Boolean(t.get<boolean>('lastCounter'));
			const pbpRaw = t.get<string>('putByPlayer');
			const put_by_player = pbpRaw !== undefined ? translateRelativeControl(pbpRaw, `${ctx}.putByPlayer`) : null;
			const nth_counter_on_self = t.get<number>('nthCounterOnSelf') ?? null;
			if (counter !== null || last_counter || put_by_player !== null || nth_counter_on_self !== null) {
				detail = { counter: { counter, last_counter, put_by_player, nth_counter_on_self } };
			}
			break;
		}
		case 'becomesTarget': {
			const targeted_by = t.get<string>('targetedBy') ?? null;
			const targeted_by_activated_ability = Boolean(t.get<boolean>('targetedByActivatedAbility'));
			const first_time_targeted_by_you_this_turn = Boolean(t.get<boolean>('firstTimeTargetedByYouThisTurn'));
			const tsf = t.get('targetingSourceFilter');
			const targeting_source_filter =
				tsf !== undefined ? translateObjectFilter(tsf, interner, `${ctx}.targetingSourceFilter`) : null;
			const tpRaw = t.get<string>('targetPlayer');
			const target_player = tpRaw !== undefined ? translateRelativeControl(tpRaw, `${ctx}.targetPlayer`) : null;
			if (
				targeted_by !== null ||
				targeted_by_activated_ability ||
				first_time_targeted_by_you_this_turn ||
				targeting_source_filter !== null ||
				target_player !== null
			) {
				detail = {
					becomesTarget: {
						targeted_by,
						targeted_by_activated_ability,
						first_time_targeted_by_you_this_turn,
						targeting_source_filter,
						target_player
					}
				};
			}
			break;
		}
		case 'attached':
		case 'unattached': {
			const hostRaw = t.get('host');
			const host = hostRaw !== undefined ? translateObjectFilter(hostRaw, interner, `${ctx}.host`) : null;
			const host_self = Boolean(t.get<boolean>('hostSelf'));
			if (host !== null || host_self) {
				detail = { attach: { host, host_self } };
			}
			break;
		}
		case 'tappedForMana':
		case 'manaAddedByLandAbility': {
			const tapped_mana_color = t.get<string>('tappedManaColor') ?? null;
			const tapped_mana_chosen_color = Boolean(t.get<boolean>('tappedManaChosenColor'));
			if (tapped_mana_color !== null || tapped_mana_chosen_color) {
				detail = { mana: { tapped_mana_color, tapped_mana_chosen_color } };
			}
			break;
		}
		case 'abilityActivated': {
			const is_loyalty_ability = Boolean(t.get<boolean>('isLoyaltyAbility'));
			const is_non_mana_ability = Boolean(t.get<boolean>('isNonManaAbility'));
			const asfRaw = t.get('abilitySourceFilter');
			const ability_source =
				asfRaw !== undefined ? translateTriggerSubject(asfRaw, interner, `${ctx}.abilitySourceFilter`) : null;
			const ability_source_controlled_by_event_player = Boolean(
				t.get<boolean>('abilitySourceControlledByEventPlayer')
			);
			if (
				is_loyalty_ability ||
				is_non_mana_ability ||
				ability_source !== null ||
				ability_source_controlled_by_event_player
			) {
				detail = {
					abilityActivated: {
						is_loyalty_ability,
						is_non_mana_ability,
						ability_source,
						ability_source_controlled_by_event_player
					}
				};
			}
			break;
		}
		case 'discard': {
			const madness_exiled = Boolean(t.get<boolean>('madnessExiled'));
			const caused_by_opponent = Boolean(t.get<boolean>('causedByOpponent'));
			if (madness_exiled || caused_by_opponent) {
				detail = { discard: { madness_exiled, caused_by_opponent } };
			}
			break;
		}
		case 'drawCard':
		case 'drawReplacement': {
			const except_first_in_draw_step = Boolean(t.get<boolean>('exceptFirstInDrawStep'));
			if (except_first_in_draw_step) {
				detail = { draw: { except_first_in_draw_step } };
			}
			break;
		}
		case 'transforms': {
			const tff = t.get('toFaceFilter');
			if (tff !== undefined) {
				detail = { transform: { to_face_filter: translateObjectFilter(tff, interner, `${ctx}.toFaceFilter`) } };
			}
			break;
		}
		case 'becomesTapped': {
			const tbpRaw = t.get<string>('tappedByPlayer');
			if (tbpRaw !== undefined) {
				detail = { tapped: { tapped_by_player: translateRelativeControl(tbpRaw, `${ctx}.tappedByPlayer`) } };
			}
			break;
		}
		case 'dieRolled':
		case 'coinFlipped': {
			const die_roll_min = t.get<number>('dieRollMin') ?? null;
			const die_roll_values = t.get<number[]>('dieRollValues') ?? [];
			const won_coin_flip = Boolean(t.get<boolean>('wonCoinFlip'));
			if (die_roll_min !== null || die_roll_values.length > 0 || won_coin_flip) {
				detail = { dieOrCoin: { die_roll_min, die_roll_values, won_coin_flip } };
			}
			break;
		}
		case 'stateTriggered': {
			const sc = t.get('stateCondition');
			if (sc !== undefined) {
				detail = { state: { condition: translateCondition(sc, interner, `${ctx}.stateCondition`) } };
			}
			break;
		}
		default: {
			const amassRaw = t.get<string>('amassSubtype');
			const amass_subtype = amassRaw !== undefined ? interner.subtype(amassRaw) : null;
			const expend_threshold = t.get<number>('expendThreshold') ?? null;
			const class_level = t.get<number>('classLevel') ?? null;
			const this_door_face_index = t.get<number>('thisDoorFaceIndex') ?? null;
			const day_night_direction = t.get<string>('dayNightDirection') ?? null;
			const final_chapter = Boolean(t.get<boolean>('finalChapter'));
			const won = t.get<boolean>('won') ?? null;
			if (
				amass_subtype !== null ||
				expend_threshold !== null ||
				class_level !== null ||
				this_door_face_index !== null ||
				day_night_direction !== null ||
				final_chapter ||
				won !== null
			) {
				detail = {
					misc: {
						amass_subtype,
						expend_threshold,
						class_level,
						this_door_face_index,
						day_night_direction,
						final_chapter,
						won
					}
				};
			}
			break;
		}
	}

	t.assertAllConsumed();
	return {
		object,
		or_self,
		or_attached_to_self,
		or_commander,
		player,
		one_or_more,
		during_turn,
		during_step,
		during_combat,
		during_main_phase,
		first_time_each_turn,
		nth_this_turn,
		nth_event_this_turn,
		attached_filter,
		watched_bound_object,
		detail
	};
}

function translateEventPattern(raw: any, isReplacement: boolean, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const evRaw = t.get<string>('event')!;
	const event = translateEventKind(evRaw, isReplacement);
	const filter = translateEventFilter(t.get('filter'), event, interner, `${ctx}.filter`);
	t.assertAllConsumed();
	return { event, filter };
}

function translateTriggerDef(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const event = t.get<string>('event')!;
	const filter = translateEventFilter(t.get('filter'), event, interner, `${ctx}.filter`);
	const scope = t.get<string>('scope') ?? null;
	const fromZoneRaw = t.get<string>('fromZone');
	const from_zones =
		fromZoneRaw === undefined
			? null
			: fromZoneRaw === 'any'
				? ZONE_BITS.all
				: zoneMask(fromZoneRaw, `${ctx}.fromZone`);
	const only_once_per_turn = Boolean(t.get<boolean>('onlyOncePerTurn'));
	const do_this_once_per_turn = Boolean(t.get<boolean>('doThisOncePerTurn'));
	const is_state_trigger = Boolean(t.get<boolean>('isStateTrigger'));
	const or = ((t.get<any[]>('or') ?? []) as any[]).map((sub, i) =>
		translateTriggerDef(sub, interner, `${ctx}.or[${i}]`)
	);
	const chapter_numbers = t.get<number[]>('chapterNumbers') ?? [];
	const is_chapter_ability = Boolean(t.get<boolean>('isChapterAbility'));
	const spell_delayed = t.get<string>('spellDelayed') ?? null;
	t.assertAllConsumed();
	return {
		event,
		filter,
		scope,
		from_zones,
		only_once_per_turn,
		do_this_once_per_turn,
		is_state_trigger,
		or,
		chapter_numbers,
		is_chapter_ability,
		spell_delayed
	};
}

// ---- ReplacementDef -------------------------------------------------------------------------

function translateAffected(raw: any, interner: Interner, ctx: string): any {
	if (raw === 'self') return 'selfObj';
	if (raw === 'attachedTo') return 'attachedTo';
	return { filter: { filter: translateObjectFilter(raw, interner, ctx) } };
}

function translateReplacementWith(raw: any, interner: Interner, ctx: string): any {
	if (Array.isArray(raw)) {
		return {
			execute: {
				steps: raw.map((s, i) => translateEffectStep(s, interner, `${ctx}[${i}]`))
			}
		};
	}

	const t = track(raw, ctx);
	const k = t.get<string>('k')!;
	let res: any;
	if (k === 'skip') {
		res = 'skip';
	} else if (k === 'modify') {
		if (t.has('damageMod') || t.has('chosenPlayerDamageMod')) {
			const isChosen = t.has('chosenPlayerDamageMod');
			const dmRaw = isChosen ? t.get('chosenPlayerDamageMod') : t.get('damageMod');
			const dmt = track(dmRaw, `${ctx}.${isChosen ? 'chosenPlayerDamageMod' : 'damageMod'}`);
			const mode = dmt.get<string>('mode')!;
			const addRaw = dmt.get('add');
			const sfRaw = dmt.get('sourceFilter');
			const tfRaw = dmt.get<string>('targetFilter');
			res = {
				damageScale: {
					spec: {
						mode,
						add: addRaw !== undefined ? translateAmount(addRaw, interner, `${ctx}.damageMod.add`) : null,
						noncombat_only: Boolean(dmt.get<boolean>('noncombatOnly')),
						combat_only: Boolean(dmt.get<boolean>('combatOnly')),
						source_filter: sfRaw !== undefined ? translateAffected(sfRaw, interner, `${ctx}.damageMod.sourceFilter`) : null,
						target_filter: isChosen ? 'chosenPlayer' : (tfRaw ?? 'any')
					}
				}
			};
			dmt.assertAllConsumed();
		} else if (t.has('noncombatDamageToOpponentCreatureAsMinusCounters')) {
			t.get('noncombatDamageToOpponentCreatureAsMinusCounters');
			res = 'damageToMinusCounters';
		} else if (t.has('damageToSelfAsPlusCounters')) {
			const ctr = t.get<string>('damageToSelfAsPlusCounters')!;
			res = { damageToSelfAsCounters: { counter: interner.counter(ctr) } };
		} else if (t.has('lifeGainMod')) {
			const lgRaw = t.get('lifeGainMod');
			const lgt = track(lgRaw, `${ctx}.lifeGainMod`);
			const mode = lgt.get<string>('mode')!;
			const addRaw = lgt.get('add');
			res = {
				lifeGainScale: {
					spec: {
						double: mode === 'double',
						add: addRaw !== undefined ? translateAmount(addRaw, interner, `${ctx}.lifeGainMod.add`) : null
					}
				}
			};
			lgt.assertAllConsumed();
		} else if (t.has('drawMod')) {
			const dwRaw = t.get('drawMod');
			const dwt = track(dwRaw, `${ctx}.drawMod`);
			res = {
				drawScale: {
					spec: {
						factor: dwt.get<number>('factor') ?? null,
						delta: dwt.get<number>('delta') ?? null,
						skip_first_in_your_draw_step: Boolean(dwt.get<boolean>('skipFirstInYourDrawStep'))
					}
				}
			};
			dwt.assertAllConsumed();
		} else if (t.has('stealOpponentExtraDraws')) {
			t.get('stealOpponentExtraDraws');
			res = 'stealOpponentExtraDraws';
		} else if (t.has('abundanceDrawChoice')) {
			t.get('abundanceDrawChoice');
			res = 'abundanceDrawChoice';
		} else if (t.has('emptyLibraryGraveyardReanimate')) {
			const elRaw = t.get('emptyLibraryGraveyardReanimate');
			const elt = track(elRaw, `${ctx}.emptyLibraryGraveyardReanimate`);
			res = {
				emptyLibraryGraveyardReanimate: {
					filter: translateObjectFilter(elt.get('filter'), interner, `${ctx}.emptyLibraryGraveyardReanimate.filter`),
					return_other_cards_to_hand: Boolean(elt.get<boolean>('returnOtherCardsToHand'))
				}
			};
			elt.assertAllConsumed();
		} else if (t.has('proliferateMultiplier')) {
			res = { proliferateMultiplier: { factor: t.get<number>('proliferateMultiplier')! } };
		} else if (t.has('regenerateSelfOnDestroy')) {
			t.get('regenerateSelfOnDestroy');
			res = 'regenerateSelfOnDestroy';
		} else {
			// ZoneChangeMod
			const to = t.get<string>('to') ?? null;
			const shuffle_into_library = Boolean(t.get<boolean>('shuffleIntoLibrary'));
			const amtRaw = t.get('amount');
			const amount = amtRaw !== undefined ? translateAmount(amtRaw, interner, `${ctx}.amount`) : null;
			const untapped = t.get<boolean>('untapped');
			const tappedRaw = t.get<boolean>('tapped');
			const tapped = untapped !== undefined ? !untapped : (tappedRaw ?? null);

			let counters: any = null;
			const cRaw = t.get('counters');
			if (cRaw !== undefined) {
				const ct = track(cRaw, `${ctx}.counters`);
				counters = [
					interner.counter(ct.get<string>('counter')!),
					translateAmount(ct.get('amount'), interner, `${ctx}.counters.amount`)
				];
				ct.assertAllConsumed();
			}

			let additional_counters: any = null;
			const acRaw = t.get('additionalCounters');
			if (acRaw !== undefined) {
				const act = track(acRaw, `${ctx}.additionalCounters`);
				additional_counters = [
					interner.counter(act.get<string>('counter')!),
					translateAmount(act.get('amount'), interner, `${ctx}.additionalCounters.amount`)
				];
				act.assertAllConsumed();
			}

			let conditional_counters: any = null;
			const ccRaw = t.get('conditionalCounters');
			if (ccRaw !== undefined) {
				const cct = track(ccRaw, `${ctx}.conditionalCounters`);
				conditional_counters = [
					translateCondition(cct.get('condition'), interner, `${ctx}.conditionalCounters.condition`),
					interner.counter(cct.get<string>('counter')!),
					translateAmount(cct.get('amount'), interner, `${ctx}.conditionalCounters.amount`)
				];
				cct.assertAllConsumed();
			}

			let conditional_or_fallback_counters: any = null;
			const cofcRaw = t.get('conditionalOrFallbackCounters');
			if (cofcRaw !== undefined) {
				const cof = track(cofcRaw, `${ctx}.conditionalOrFallbackCounters`);
				conditional_or_fallback_counters = [
					translateCondition(cof.get('condition'), interner, `${ctx}.conditionalOrFallbackCounters.condition`),
					interner.counter(cof.get<string>('counter')!),
					cof.get<number>('thenCount')!,
					cof.get<number>('elseCount')!
				];
				cof.assertAllConsumed();
			}

			let counters_per_artifact_mana: number | null = null;
			const cpamRaw = t.get('countersPerArtifactMana');
			if (cpamRaw !== undefined) {
				const cpamt = track(cpamRaw, `${ctx}.countersPerArtifactMana`);
				counters_per_artifact_mana = interner.counter(cpamt.get<string>('counter')!);
				cpamt.assertAllConsumed();
			}

			let copy: any = null;
			const copyOf = t.get('copyOf');
			const copyFromGy = t.get('copyFromGraveyards');
			const copyOptional = t.get<boolean>('copyOptional');
			const copyMods = t.get('copyModifications');
			if (copyFromGy !== undefined) {
				const cfgt = track(copyFromGy, `${ctx}.copyFromGraveyards`);
				const cmRaw = cfgt.get('copyModifications');
				copy = {
					filter: translateObjectFilter(cfgt.get('filter'), interner, `${ctx}.copyFromGraveyards.filter`),
					optional: Boolean(cfgt.get<boolean>('optional')),
					from_graveyards: true,
					tapped_if_copied: Boolean(cfgt.get<boolean>('tappedIfCopied')),
					modifications: cmRaw !== undefined ? translateCopyMod(cmRaw, interner, `${ctx}.copyFromGraveyards.copyModifications`) : null
				};
				cfgt.assertAllConsumed();
			} else if (copyOf !== undefined) {
				copy = {
					filter: translateObjectFilter(copyOf, interner, `${ctx}.copyOf`),
					optional: copyOptional ?? true,
					from_graveyards: false,
					tapped_if_copied: false,
					modifications: copyMods !== undefined ? translateCopyMod(copyMods, interner, `${ctx}.copyModifications`) : null
				};
			}

			const etb_choices: any[] = [];
			const chooseSubType = t.get<string>('chooseSubType');
			if (chooseSubType !== undefined) etb_choices.push({ subType: { scope: chooseSubType } });
			const chooseSubTypeOpts = t.get<string[]>('chooseSubTypeOptions');
			if (chooseSubTypeOpts !== undefined) {
				etb_choices.push({ subTypeOptions: { subtypes: chooseSubTypeOpts.map((s) => interner.subtype(s)) } });
			}
			const chooseColor = t.get('chooseColor');
			if (chooseColor !== undefined) {
				const cct = track(chooseColor, `${ctx}.chooseColor`);
				etb_choices.push({ color: { exclude: cct.get<string>('exclude') ?? null } });
				cct.assertAllConsumed();
			}
			if (t.get<boolean>('chooseTwoColors')) etb_choices.push('twoColors');
			const chooseCardName = t.get('chooseCardName');
			const lookOppHand = Boolean(t.get<boolean>('lookAtOpponentHandBeforeCardName'));
			if (chooseCardName !== undefined) {
				const ccnt = track(chooseCardName, `${ctx}.chooseCardName`);
				etb_choices.push({
					cardName: {
						nonland_only: Boolean(ccnt.get<boolean>('nonlandOnly')),
						look_at_opponent_hand: lookOppHand
					}
				});
				ccnt.assertAllConsumed();
			}
			const chooseCounter = t.get<string[]>('chooseCounter');
			if (chooseCounter !== undefined) {
				etb_choices.push({ counter: { options: chooseCounter.map((c) => interner.counter(c)) } });
			}
			const chooseAnchorWord = t.get<[string, string]>('chooseAnchorWord');
			if (chooseAnchorWord !== undefined) {
				etb_choices.push({ anchorWord: { words: chooseAnchorWord } });
			}
			const choosePlayer = t.get<string>('choosePlayer');
			if (choosePlayer !== undefined) {
				etb_choices.push({ player: { opponent_only: choosePlayer === 'opponent' } });
			}
			if (t.get<boolean>('chooseTwoPlayers')) etb_choices.push('twoPlayers');
			if (t.get<boolean>('chooseParity')) etb_choices.push('parity');
			const chooseCardType = t.get('chooseCardType');
			if (chooseCardType !== undefined) {
				const ctt = track(chooseCardType, `${ctx}.chooseCardType`);
				etb_choices.push({
					cardType: {
						exclude: cardTypeMask(ctt.get<string[]>('exclude'), `${ctx}.chooseCardType.exclude`),
						options: cardTypeMask(ctt.get<string[]>('options'), `${ctx}.chooseCardType.options`),
						look_at_opponent_hand: Boolean(ctt.get<boolean>('lookAtOpponentHand'))
					}
				});
				ctt.assertAllConsumed();
			}
			const chooseNumber = t.get('chooseNumber');
			if (chooseNumber !== undefined) {
				const cnt = track(chooseNumber, `${ctx}.chooseNumber`);
				etb_choices.push({
					number: {
						min: cnt.get<number>('min') ?? null,
						max: cnt.get<number>('max') ?? null
					}
				});
				cnt.assertAllConsumed();
			}
			const chooseObj = t.get('chooseObjectOnBattlefield');
			if (chooseObj !== undefined) {
				const cot = track(chooseObj, `${ctx}.chooseObjectOnBattlefield`);
				etb_choices.push({
					objectOnBattlefield: {
						filter: translateObjectFilter(cot.get('filter'), interner, `${ctx}.chooseObjectOnBattlefield.filter`),
						optional: Boolean(cot.get<boolean>('optional'))
					}
				});
				cot.assertAllConsumed();
			}

			const pay_life_or_enter_tapped = t.get<number>('payLifeOrEnterTapped') ?? null;
			const rfhoet = t.get('revealFromHandOrEnterTapped');
			const reveal_from_hand_or_enter_tapped =
				rfhoet !== undefined ? translateObjectFilter(rfhoet, interner, `${ctx}.revealFromHandOrEnterTapped`) : null;
			const ruc = t.get('revealUnlessControls');
			const reveal_unless_controls =
				ruc !== undefined ? translateObjectFilter(ruc, interner, `${ctx}.revealUnlessControls`) : null;
			const enters_prepared = Boolean(t.get<boolean>('entersPrepared'));
			const becomes_day_if_neither = Boolean(t.get<boolean>('becomesDayIfNeither'));
			const enter_under_opponent_control = Boolean(t.get<boolean>('enterUnderOpponentControl'));
			const ewc = t.get<string>('exileWithCounter');
			const exile_with_counter = ewc !== undefined ? interner.counter(ewc) : null;

			let opponent_discard_to_battlefield: any = null;
			const odbRaw = t.get('opponentDiscardToBattlefield');
			if (odbRaw !== undefined) {
				const odbt = track(odbRaw, `${ctx}.opponentDiscardToBattlefield`);
				const cSpec = odbt.get('counters');
				if (cSpec !== undefined) {
					const cst = track(cSpec, `${ctx}.opponentDiscardToBattlefield.counters`);
					opponent_discard_to_battlefield = {
						withCounters: {
							counter: interner.counter(cst.get<string>('counter')!),
							count: cst.get<number>('count')!
						}
					};
					cst.assertAllConsumed();
				} else {
					opponent_discard_to_battlefield = 'plain';
				}
				odbt.assertAllConsumed();
			}

			const ddeRaw = t.get<boolean | string>('dealtDamageBySelfExileOnDie');
			const dealt_damage_exile_on_die =
				ddeRaw === true
					? 'selfSource'
					: ddeRaw === 'controlledSource'
						? 'controlledSource'
						: ddeRaw === 'controlledSourceOpponentCreature'
							? 'controlledSourceOpponentCreature'
							: null;
			const exile_and_extra_turn_on_bf_to_gy = Boolean(t.get<boolean>('exileAndExtraTurnOnBattlefieldToGraveyard'));

			let dies_exile_and_reflexive: any = null;
			const derRaw = t.get('diesExileAndReflexive');
			if (derRaw !== undefined) {
				const dert = track(derRaw, `${ctx}.diesExileAndReflexive`);
				const payMana = translateManaCost(dert.get<string>('payManaCost'));
				const tsRaw = dert.get('tokenSpec');
				const tst = track(tsRaw, `${ctx}.diesExileAndReflexive.tokenSpec`);
				const triggerText = tst.get<string>('triggerText')!;
				const tok = translateTokenSpec(
					{
						name: tst.get<string>('name'),
						typeLine: tst.get<string>('typeLine'),
						power: tst.get<number>('power'),
						toughness: tst.get<number>('toughness'),
						colors: tst.get<string[]>('colors'),
						keywords: []
					},
					interner,
					`${ctx}.diesExileAndReflexive.tokenSpec`
				);
				tst.assertAllConsumed();
				dert.assertAllConsumed();
				dies_exile_and_reflexive = [payMana, tok, triggerText];
			}

			let etb_discard_for_keyword_counters: number[] = [];
			const edfkRaw = t.get('etbDiscardForKeywordCounters');
			if (edfkRaw !== undefined) {
				const edfkt = track(edfkRaw, `${ctx}.etbDiscardForKeywordCounters`);
				etb_discard_for_keyword_counters = (edfkt.get<string[]>('keywords') ?? []).map((kw) => interner.keyword(kw));
				edfkt.assertAllConsumed();
			}

			let etb_remove_counters_for_plus_counters: any = null;
			const ercRaw = t.get('etbRemoveCountersForPlusCounters');
			if (ercRaw !== undefined) {
				const erct = track(ercRaw, `${ctx}.etbRemoveCountersForPlusCounters`);
				const mult = erct.get<number>('multiplier')!;
				const fRaw = erct.get('filter');
				etb_remove_counters_for_plus_counters = [
					mult,
					fRaw !== undefined ? translateObjectFilter(fRaw, interner, `${ctx}.etbRemoveCountersForPlusCounters.filter`) : null
				];
				erct.assertAllConsumed();
			}

			res = {
				zoneChange: {
					mod_spec: {
						to,
						shuffle_into_library,
						amount,
						tapped,
						counters,
						additional_counters,
						conditional_counters,
						conditional_or_fallback_counters,
						counters_per_artifact_mana,
						copy,
						etb_choices,
						pay_life_or_enter_tapped,
						reveal_from_hand_or_enter_tapped,
						reveal_unless_controls,
						enters_prepared,
						becomes_day_if_neither,
						enter_under_opponent_control,
						exile_with_counter,
						opponent_discard_to_battlefield,
						dealt_damage_exile_on_die,
						exile_and_extra_turn_on_bf_to_gy,
						dies_exile_and_reflexive,
						etb_discard_for_keyword_counters,
						etb_remove_counters_for_plus_counters
					}
				}
			};
		}
	} else {
		throw new Error(`Unknown ReplacementWith k="${k}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

function translateReplacementDef(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const replaces = translateEventPattern(t.get('replaces'), true, interner, `${ctx}.replaces`);
	const withVal = translateReplacementWith(t.get('with'), interner, `${ctx}.with`);
	const self_replacement = Boolean(t.get<boolean>('selfReplacement'));
	const whoRaw = t.get('who');
	const who = whoRaw !== undefined ? translatePlayerFilter(whoRaw, `${ctx}.who`) : null;
	const condRaw = t.get('condition');
	const condition = condRaw !== undefined ? translateCondition(condRaw, interner, `${ctx}.condition`) : null;
	t.assertAllConsumed();
	return { replaces, with: withVal, self_replacement, who, condition };
}

// ---- RuleMod, LayerMod, StaticDef -----------------------------------------------------------

function translateRuleMod(rule: string, paramsRaw: any, interner: Interner, ctx: string): any {
	const pt = paramsRaw ? track(paramsRaw, `${ctx}.params`) : null;
	let res: any;
	switch (rule) {
		case 'noMaxHandSize':
		case 'cantLose':
		case 'dontLoseAtZeroOrLessLife':
		case 'opponentsCantWin':
		case 'castOnlySorcerySpeed':
		case 'oneSpellPerTurn':
		case 'castOnlyFromHand':
		case 'castOnlyDuringOwnTurn':
		case 'activateOnlyDuringOwnTurn':
		case 'playerHexproof':
		case 'playerShroud':
		case 'lifeTotalCantChange':
		case 'allOffBattlefieldAndSpellsColorless':
		case 'damageCantBePrevented':
		case 'cantGainLife':
		case 'skipDrawStep':
		case 'cantCastChosenName':
		case 'cantCastSameNameAsLinkedExile':
		case 'cantCastDuringCombat':
		case 'cantPlayLands':
		case 'cantDrawCards':
		case 'cantDrawExtraCards':
		case 'flagbearer':
		case 'graveyardCantBeTargeted':
		case 'damageToYouAsInfect':
		case 'allDamageHasWither':
		case 'skipExtraTurns':
		case 'immuneToOpponentForcedSacrifice':
		case 'immuneToOpponentForcedDiscard':
		case 'playerProtectionFromChosenCardType':
		case 'ignoreHexproof':
		case 'suppressWardTriggers':
			res = rule;
			break;
		case 'maxHandSizeDelta':
			res = { maxHandSizeDelta: { delta: pt!.get<number>('delta')! } };
			break;
		case 'setMaxHandSize':
			res = { setMaxHandSize: { size: pt!.get<number>('size')! } };
			break;
		case 'filteredSpellCapPerTurn': {
			const f = pt?.get('filter');
			res = {
				filteredSpellCapPerTurn: {
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.params.filter`) : null,
					max: pt!.get<number>('max')!
				}
			};
			break;
		}
		case 'castAsThoughFlash': {
			const sp = pt?.get('spells');
			res = {
				castAsThoughFlash: {
					spells: sp !== undefined ? translateObjectFilter(sp, interner, `${ctx}.params.spells`) : null,
					self_only: Boolean(pt?.get<boolean>('selfOnly')),
					first_matching_this_turn: Boolean(pt?.get<boolean>('firstMatchingThisTurn')),
					sacrifice_at_next_cleanup_if_non_sorcery: Boolean(pt?.get<boolean>('sacrificeAtNextCleanupIfNonSorcery'))
				}
			};
			break;
		}
		case 'attackTax': {
			const costStr = pt?.get<string>('cost');
			const dyn = pt?.get('dynamicAmount');
			const aff = pt?.get('affected');
			res = {
				attackTax: {
					generic: pt?.get<number>('generic') ?? null,
					cost: costStr !== undefined ? translateManaCost(costStr) : null,
					mana_symbol: pt?.get<string>('manaSymbol') ?? null,
					dynamic_amount: dyn !== undefined ? translateAmount(dyn, interner, `${ctx}.params.dynamicAmount`) : null,
					affected: aff !== undefined ? translateAffected(aff, interner, `${ctx}.params.affected`) : null,
					defending: pt?.get<string>('defending') ?? null
				}
			};
			break;
		}
		case 'blockTax': {
			const dyn = pt?.get('dynamicAmount');
			const aff = pt?.get('affected');
			res = {
				blockTax: {
					generic: pt?.get<number>('generic') ?? null,
					dynamic_amount: dyn !== undefined ? translateAmount(dyn, interner, `${ctx}.params.dynamicAmount`) : null,
					affected: aff !== undefined ? translateAffected(aff, interner, `${ctx}.params.affected`) : null
				}
			};
			break;
		}
		case 'searchControl':
			res = {
				searchControl: {
					exiles_found_cards: Boolean(pt?.get<boolean>('exilesFoundCards')),
					grant_play_from_exile: Boolean(pt?.get<boolean>('grantPlayFromExile')),
					spend_mana_as_any_color: Boolean(pt?.get<boolean>('spendManaAsAnyColor'))
				}
			};
			break;
		case 'spendManaAsAnyColor': {
			const sf = pt?.get('sourceFilter');
			res = {
				spendManaAsAnyColor: {
					abilities_only: Boolean(pt?.get<boolean>('abilitiesOnly')),
					source_filter: sf !== undefined ? translateObjectFilter(sf, interner, `${ctx}.params.sourceFilter`) : null
				}
			};
			break;
		}
		case 'opponentsCantCastDuringYourTurn':
			res = { opponentsCantCastDuringYourTurn: { spells_only: Boolean(pt?.get<boolean>('spellsOnly')) } };
			break;
		case 'extraLandPlays':
			res = { extraLandPlays: { count: pt!.get<number>('count')! } };
			break;
		case 'cantCastMatchingSpells': {
			const f = pt?.get('filter');
			res = {
				cantCastMatchingSpells: {
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.params.filter`) : null,
					from_zones: zoneMask(pt?.get('fromZones'), `${ctx}.params.fromZones`)
				}
			};
			break;
		}
		case 'cantSearchLibraries':
			res = { cantSearchLibraries: { top_n: pt?.get<number>('topN') ?? null } };
			break;
		case 'cantPayLifeOrSacrificeForCosts': {
			const sf = pt?.get('sacrificeFilter');
			res = {
				cantPayLifeOrSacrificeForCosts: {
					cant_pay_life: Boolean(pt?.get<boolean>('cantPayLife')),
					non_mana_abilities_only: Boolean(pt?.get<boolean>('nonManaAbilitiesOnly')),
					sacrifice_filter:
						sf === undefined
							? null
							: sf === 'any'
								? translateObjectFilter({}, interner, `${ctx}.params.sacrificeFilter`)
								: translateObjectFilter(sf, interner, `${ctx}.params.sacrificeFilter`)
				}
			};
			break;
		}
		case 'legendRuleExempt': {
			const f = pt?.get('filter');
			res = {
				legendRuleExempt: {
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.params.filter`) : null
				}
			};
			break;
		}
		case 'untapStepCap': {
			const f = pt?.get('filter');
			res = {
				untapStepCap: {
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.params.filter`) : null,
					max: pt!.get<number>('max')!
				}
			};
			break;
		}
		case 'playerCantGetCounters': {
			const ctr = pt?.get<string>('counter');
			res = { playerCantGetCounters: { counter: ctr !== undefined ? interner.counter(ctr) : null } };
			break;
		}
		default:
			throw new Error(`Unknown RuleModKind "${rule}" at ${ctx}`);
	}
	if (pt) pt.assertAllConsumed();
	return res;
}

function translateLayerMod(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const k = t.get<string>('k')!;
	let res: any;
	switch (k) {
		case 'setController':
			res = { setController: { controller: translatePlayerRef(t.get('controller'), interner, `${ctx}.controller`) } };
			break;
		case 'pt':
			res = {
				pt: {
					power: translateAmount(t.get('power'), interner, `${ctx}.power`),
					toughness: translateAmount(t.get('toughness'), interner, `${ctx}.toughness`)
				}
			};
			break;
		case 'setBasePT':
			res = {
				setBasePt: {
					power: translateAmount(t.get('power'), interner, `${ctx}.power`),
					toughness: translateAmount(t.get('toughness'), interner, `${ctx}.toughness`)
				}
			};
			break;
		case 'setBasePower':
			res = { setBasePower: { power: translateAmount(t.get('power'), interner, `${ctx}.power`) } };
			break;
		case 'setBaseToughness':
			res = { setBaseToughness: { toughness: translateAmount(t.get('toughness'), interner, `${ctx}.toughness`) } };
			break;
		case 'switchPT':
			res = 'switchPt';
			break;
		case 'addKeywords': {
			const pae = t.get<string>('protectionAttachmentExemption');
			res = {
				addKeywords: {
					keywords: (t.get<string[]>('keywords') ?? []).map((kw) => interner.keyword(kw)),
					protection_attachment_exemption: pae === 'self' ? 'selfObj' : (pae ?? null)
				}
			};
			break;
		}
		case 'removeKeywords':
			res = {
				removeKeywords: {
					keywords: (t.get<string[]>('keywords') ?? []).map((kw) => interner.keyword(kw)),
					cant_have_or_gain: Boolean(t.get<boolean>('cantHaveOrGain'))
				}
			};
			break;
		case 'removeAllAbilities':
			res = { removeAllAbilities: { keep_mana_abilities: Boolean(t.get<boolean>('keepManaAbilities')) } };
			break;
		case 'addTypes':
		case 'setTypes':
			res = {
				[k]: {
					types: cardTypeMask(t.get<string[]>('types'), `${ctx}.types`, true),
					subtypes: (t.get<string[]>('subtypes') ?? []).map((s) => interner.subtype(s))
				}
			};
			break;
		case 'removeTypes':
			res = { removeTypes: { types: cardTypeMask(t.get<string[]>('types'), `${ctx}.types`, true) } };
			break;
		case 'setSubtypes':
			res = { setSubtypes: { subtypes: (t.get<string[]>('subtypes') ?? []).map((s) => interner.subtype(s)) } };
			break;
		case 'allCreatureTypes':
		case 'addChosenSubtype':
		case 'setChosenSubtype':
		case 'setChosenColor':
		case 'addChosenColor':
		case 'protectionFromChosenPlayer':
		case 'protectionFromChosenCardType':
			res = k;
			break;
		case 'setColors':
		case 'addColors':
			res = { [k]: { colors: colorMask(t.get<string[]>('colors'), `${ctx}.colors`) } };
			break;
		case 'grantAbility':
			res = { grantAbility: { ability: translateAbilityDef(t.get('ability'), interner, `${ctx}.ability`) } };
			break;
		case 'protectionFromChosenColor': {
			const pae = t.get<string>('protectionAttachmentExemption');
			res = {
				protectionFromChosenColor: {
					protection_attachment_exemption: pae === 'self' ? 'selfObj' : (pae ?? null)
				}
			};
			break;
		}
		case 'setName':
			res = { setName: { name: t.get<string>('name')! } };
			break;
		case 'grantAbilitiesFromObjects': {
			const fromRaw = t.get('from');
			const ft = track(fromRaw, `${ctx}.from`);
			const fk = ft.get<string>('k')!;
			let from: any;
			if (fk === 'exiledWithSelf' || fk === 'battlefield') {
				from = { [fk]: { filter: translateObjectFilter(ft.get('filter'), interner, `${ctx}.from.filter`) } };
			} else if (fk === 'exiledCardsWithCounter') {
				const f = ft.get('filter');
				from = {
					exiledCardsWithCounter: {
						counter: interner.counter(ft.get<string>('counter')!),
						owner: ft.get<string>('owner') ?? null,
						filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.from.filter`) : null
					}
				};
			} else {
				throw new Error(`Unknown AbilityGrantSource k="${fk}" at ${ctx}`);
			}
			ft.assertAllConsumed();
			res = {
				grantAbilitiesFromObjects: {
					from,
					mana_as_any_color: Boolean(t.get<boolean>('manaAsAnyColor')),
					once_each_turn: Boolean(t.get<boolean>('onceEachTurn')),
					loyalty_only: Boolean(t.get<boolean>('loyaltyOnly'))
				}
			};
			break;
		}
		case 'copyKeywordsFromExiled':
			res = {
				copyKeywordsFromExiled: {
					keywords: (t.get<string[]>('keywords') ?? []).map((kw) => interner.keyword(kw))
				}
			};
			break;
		case 'copyStatsAndSubtypesFromLastExiled':
			res = {
				copyStatsAndSubtypesFromLastExiled: {
					include_subtypes: Boolean(t.get<boolean>('includeSubtypes')),
					keep_self_name: Boolean(t.get<boolean>('keepSelfName'))
				}
			};
			break;
		default:
			throw new Error(`Unknown LayerMod k="${k}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

function translateSpellOrAbilityFilter(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const k = t.get<string>('k')!;
	let res: any;
	if (k === 'self') {
		res = 'selfObj';
	} else if (k === 'spell') {
		const ack = t.get<string>('altCostKeyword');
		res = {
			spell: {
				filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
				alt_cost_keyword: ack !== undefined ? interner.keyword(ack) : null
			}
		};
	} else if (k === 'ability') {
		const kw = t.get<string>('keyword');
		const f = t.get('filter');
		const tf = t.get('targetsFilter');
		res = {
			ability: {
				keyword: kw !== undefined ? interner.keyword(kw) : null,
				filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null,
				non_mana_only: Boolean(t.get<boolean>('nonManaOnly')),
				loyalty_only: Boolean(t.get<boolean>('loyaltyOnly')),
				source_zone: t.get<string>('sourceZone') ?? null,
				self_source_only: Boolean(t.get<boolean>('selfSourceOnly')),
				attached_source_only: Boolean(t.get<boolean>('attachedSourceOnly')),
				targets_self: Boolean(t.get<boolean>('targetsSelf')),
				targets_attached: Boolean(t.get<boolean>('targetsAttached')),
				targets_filter: tf !== undefined ? translateObjectFilter(tf, interner, `${ctx}.targetsFilter`) : null,
				first_matching_this_turn: Boolean(t.get<boolean>('firstMatchingThisTurn'))
			}
		};
	} else {
		throw new Error(`Unknown SpellOrAbilityFilter k="${k}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

function translateCombatRuleSpec(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const kind = t.get<string>('kind')!;
	let res: any;
	switch (kind) {
		case 'cantBlockExcept':
		case 'cantBeBlockedBy':
		case 'cantAttackUnlessDefenderControls':
		case 'cantBeBlockedIfDefenderControls':
		case 'cantBlockFilter':
		case 'cantAttackIfDefenderControls':
		case 'cantBlockIfYouControl':
			res = { [kind]: { filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`) } };
			break;
		case 'additionalBlockCount': {
			const c = t.get<number | 'unlimited'>('count')!;
			res = { additionalBlockCount: { count: c === 'unlimited' ? null : c } };
			break;
		}
		case 'additionalBlockCountDynamic':
			res = { additionalBlockCountDynamic: { amount: translateAmount(t.get('amount'), interner, `${ctx}.amount`) } };
			break;
		case 'cantBeBlockedExceptBy': {
			const of = t.get('orFilter');
			res = {
				cantBeBlockedExceptBy: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					or_filter: of !== undefined ? translateObjectFilter(of, interner, `${ctx}.orFilter`) : null
				}
			};
			break;
		}
		case 'maxBlockers':
			res = { maxBlockers: { max: t.get<number>('max')! } };
			break;
		case 'minBlockers':
			res = { minBlockers: { min: t.get<number>('min')! } };
			break;
		case 'globalMaxAttackers':
			res = {
				globalMaxAttackers: {
					max: t.get<number>('max')!,
					against_you_only: Boolean(t.get<boolean>('againstYouOnly'))
				}
			};
			break;
		case 'globalMaxBlockers':
			res = { globalMaxBlockers: { max: t.get<number>('max')! } };
			break;
		case 'ignoreLandwalk':
			res = { ignoreLandwalk: { keyword: interner.keyword(t.get<string>('keyword')!) } };
			break;
		case 'canBlockAsThoughReach': {
			const f = t.get('filter');
			res = {
				canBlockAsThoughReach: {
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null
				}
			};
			break;
		}
		case 'crewSaddlePowerMod':
			res = {
				crewSaddlePowerMod: {
					applies_to: t.get<string>('appliesTo')!,
					delta: t.get<number>('delta') ?? null,
					use_toughness: Boolean(t.get<boolean>('useToughness'))
				}
			};
			break;
		case 'cantBeBlockedByPowerLessThanSelf':
		case 'cantBeBlockedByPowerGreaterThanSelf':
		case 'mustBeBlockedIfAble':
		case 'allAbleBlockers':
		case 'cantAttackAlone':
		case 'cantBlockAlone':
		case 'assignCombatDamageAsThoughUnblocked':
		case 'canAttackDespiteDefender':
		case 'cantBlockPowerGreaterThanSelf':
		case 'cantBlockPowerLessThanSelf':
		case 'isGoaded':
		case 'cantAttackAlreadyAttackedPlayerThisTurn':
		case 'cantAttackUnlessMoreCreaturesThanDefender':
		case 'cantBlockUnlessMoreCreaturesThanAttacker':
		case 'canAttackAsThoughHaste':
		case 'mustAttackAttachedController':
			res = kind;
			break;
		default:
			throw new Error(`Unknown CombatRuleSpec kind="${kind}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

function translateStaticDef(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const k = t.get<string>('k')!;
	const condRaw = t.get('condition');
	const condition = condRaw !== undefined ? translateCondition(condRaw, interner, `${ctx}.condition`) : null;

	let body: any;
	switch (k) {
		case 'continuous':
			body = {
				continuous: {
					layer: t.get<string>('layer')!,
					affected: translateAffected(t.get('affected'), interner, `${ctx}.affected`),
					modifier: translateLayerMod(t.get('mod'), interner, `${ctx}.mod`),
					active_in_zone: t.get<string>('activeInZone') ?? null
				}
			};
			break;
		case 'costModifier': {
			const whoRaw = t.get<any>('who');
			const whoEnchanted = Boolean(t.get<boolean>('whoEnchantedPlayer')) || whoRaw === 'enchantedPlayer';
			body = {
				costModifier: {
					affects: translateSpellOrAbilityFilter(t.get('affects'), interner, `${ctx}.affects`),
					delta: translateCostDelta(t.get('delta'), interner, `${ctx}.delta`),
					who: whoRaw === 'enchantedPlayer' ? { relation: 'any' } : translatePlayerFilter(whoRaw, `${ctx}.who`),
					who_enchanted_player: whoEnchanted,
					active_zones: zoneMask(t.get('activeZones'), `${ctx}.activeZones`)
				}
			};
			break;
		}
		case 'ruleModifier':
			body = {
				ruleModifier: {
					rule: translateRuleMod(t.get<string>('rule')!, t.get('params'), interner, ctx),
					who: translatePlayerFilter(t.get('who'), `${ctx}.who`)
				}
			};
			break;
		case 'restriction':
			body = {
				restriction: {
					affected: translateAffected(t.get('affected'), interner, `${ctx}.affected`),
					restriction: t.get<string>('restriction')!
				}
			};
			break;
		case 'multiplier': {
			const fRaw = t.get<any>('filter');
			const filter = fRaw !== undefined ? translateObjectFilter(fRaw, interner, `${ctx}.filter`) : null;
			const ctr = t.get<string>('counter');
			const causeRaw = t.get('cause');
			const etRaw = t.get('extraToken');
			const etc = t.get<string>('extraTokenCount');
			const wp = t.get<string>('whoPlaces');
			const wc = t.get<string>('whoCreates');
			body = {
				multiplier: {
					what: t.get<string>('what')!,
					factor: t.get<number>('factor')!,
					delta: t.get<number>('delta') ?? 0,
					filter,
					counter: ctr !== undefined ? interner.counter(ctr) : null,
					cause: causeRaw !== undefined ? translateEventPattern(causeRaw, false, interner, `${ctx}.cause`) : null,
					cause_or: (t.get<any[]>('causeOr') ?? []).map((c, i) =>
						translateEventPattern(c, false, interner, `${ctx}.causeOr[${i}]`)
					),
					round: t.get<string>('round') ?? null,
					applies_to_players: Boolean(t.get<boolean>('appliesToPlayers')),
					who_places: wp !== undefined ? translateRelativeControl(wp, `${ctx}.whoPlaces`) : null,
					who_creates: wc !== undefined ? translateRelativeControl(wc, `${ctx}.whoCreates`) : null,
					extra_token: etRaw !== undefined ? translateTokenSpec(etRaw, interner, `${ctx}.extraToken`) : null,
					extra_token_matching_count: etc === 'matching',
					trigger_source_attached_to: Boolean(t.get<boolean>('triggerSourceAttachedTo'))
				}
			};
			break;
		}
		case 'pregameAction': {
			const act = t.get<string>('action');
			if (act !== 'beginOnBattlefield') throw new Error(`Unknown pregameAction "${act}" at ${ctx}`);
			body = 'pregameBeginOnBattlefield';
			break;
		}
		case 'combatRule':
			body = {
				combatRule: {
					affected: translateAffected(t.get('affected'), interner, `${ctx}.affected`),
					rule: translateCombatRuleSpec(t.get('rule'), interner, `${ctx}.rule`)
				}
			};
			break;
		case 'cantActivateAbilities':
			body = {
				cantActivateAbilities: {
					affected: translateAffected(t.get('affected'), interner, `${ctx}.affected`),
					allow_mana_abilities: Boolean(t.get<boolean>('allowManaAbilities'))
				}
			};
			break;
		case 'topOfLibraryVisibility':
			body = {
				topOfLibraryVisibility: {
					reveal_to_all: t.get<string>('mode') === 'reveal',
					all_players: t.get<string>('players') === 'all'
				}
			};
			break;
		case 'zonePlayPermission': {
			const sf = t.get('spellFilter');
			const rc = t.get<string>('requireCounter');
			const co = t.get<string>('cardOwner');
			body = {
				zonePlayPermission: {
					zone: t.get<string>('zone')!,
					allow_lands: Boolean(t.get<boolean>('allowLands')),
					allow_spells: Boolean(t.get<boolean>('allowSpells')),
					spell_filter: sf !== undefined ? translateObjectFilter(sf, interner, `${ctx}.spellFilter`) : null,
					self_only: t.get<string>('affects') === 'self',
					during_your_turn_only: Boolean(t.get<boolean>('duringYourTurnOnly')),
					slot_mode: t.get<string>('slotMode') ?? null,
					exile_if_put_into_graveyard: Boolean(t.get<boolean>('exileIfPutIntoGraveyard')),
					exiled_with_self: Boolean(t.get<boolean>('exiledWithSelf')),
					require_counter: rc !== undefined ? interner.counter(rc) : null,
					card_owner: co !== undefined ? translateRelativeControl(co, `${ctx}.cardOwner`) : null,
					spend_mana_as_any_color: Boolean(t.get<boolean>('spendManaAsAnyColor')),
					enters_tapped: Boolean(t.get<boolean>('entersTapped')),
					grant_haste_until_eot: Boolean(t.get<boolean>('grantHasteUntilEndOfTurn')),
					put_into_graveyard_from_non_battlefield_this_turn: Boolean(
						t.get<boolean>('putIntoGraveyardFromNonBattlefieldThisTurn')
					),
					alt_cost_defs: (t.get<any[]>('altCostDefs') ?? []).map((c, i) =>
						translateCostDef(c, interner, `${ctx}.altCostDefs[${i}]`)
					),
					grant_flash: Boolean(t.get<boolean>('grantFlash'))
				}
			};
			break;
		}
		case 'additionalCastCost':
			body = {
				additionalCastCost: {
					costs: (t.get<any[]>('costs') ?? []).map((c, i) => translateCostDef(c, interner, `${ctx}.costs[${i}]`))
				}
			};
			break;
		case 'altCastPermission': {
			const rawMana = t.get<string>('manaCost')!;
			const use_printed_mana_cost = rawMana === '__PRINTED__';
			const mana_cost = use_printed_mana_cost ? translateManaCost('') : translateManaCost(rawMana);
			const affectsRaw = t.get<any>('affects');
			let affected: any;
			if (affectsRaw === 'self') {
				affected = 'selfObj';
			} else {
				const aft = track(affectsRaw, `${ctx}.affects`);
				affected = { filter: { filter: translateObjectFilter(aft.get('filter'), interner, `${ctx}.affects.filter`) } };
				aft.assertAllConsumed();
			}
			const maxMvSelfCtr = t.get<string>('maxManaValueBySelfCounters');
			const maxMvCtrl = t.get('maxManaValueByControlledCount');
			const addPer = t.get('additionalPerMetric');
			const enters_with_counters: Array<[number, number]> = [];
			const ec = t.get('enterCounters');
			if (ec !== undefined) {
				const ect = track(ec, `${ctx}.enterCounters`);
				enters_with_counters.push([interner.counter(ect.get<string>('counter')!), ect.get<number>('count')!]);
				ect.assertAllConsumed();
			}
			const ewc = t.get<Record<string, number>>('entersWithCounters');
			if (ewc !== undefined) {
				for (const [cName, cnt] of Object.entries(ewc).sort(([a], [b]) => asciiSort(a, b))) {
					if (cnt !== undefined) enters_with_counters.push([interner.counter(cName), cnt]);
				}
			}
			const payLifeMV = Boolean(t.get<boolean>('payLifeEqualToManaValue')) || Boolean(t.get<boolean>('payLifeEqualToSpellMV'));
			body = {
				altCastPermission: {
					mana_cost,
					use_printed_mana_cost,
					cost_defs: (t.get<any[]>('costDefs') ?? []).map((c, i) =>
						translateCostDef(c, interner, `${ctx}.costDefs[${i}]`)
					),
					affected,
					allowed_zones: zoneMask(t.get('allowedZones'), `${ctx}.allowedZones`),
					once_each_turn: Boolean(t.get<boolean>('onceEachTurn')),
					during_your_turn_only: Boolean(t.get<boolean>('duringYourTurnOnly')),
					grant_flash: Boolean(t.get<boolean>('grantFlash')),
					any_player: Boolean(t.get<boolean>('anyPlayer')),
					dynamic_mana_cost_from_mv: Boolean(t.get<boolean>('dynamicManaCostFromMV')),
					max_mv_by_self_counters: maxMvSelfCtr !== undefined ? interner.counter(maxMvSelfCtr) : null,
					max_mv_by_controlled_count:
						maxMvCtrl !== undefined ? translateObjectFilter(maxMvCtrl, interner, `${ctx}.maxManaValueByControlledCount`) : null,
					enters_with_counters,
					additional_only: Boolean(t.get<boolean>('additionalOnly')),
					additional_per_metric:
						addPer !== undefined ? translateAmount(addPer, interner, `${ctx}.additionalPerMetric`) : null,
					require_zone_permission: Boolean(t.get<boolean>('requireZonePermission')),
					pay_life_equal_to_mv: payLifeMV,
					slot_mode: t.get<string>('slotMode') ?? null
				}
			};
			break;
		}
		case 'mayChooseNotToUntap':
		case 'assignCombatDamageByToughness':
		case 'untapDuringOtherUntapSteps':
		case 'damageNotRemovedInCleanup':
			body = { [k]: { affected: translateAffected(t.get('affected'), interner, `${ctx}.affected`) } };
			break;
		case 'commanderDesignation':
		case 'entersPrepared':
		case 'draftNoOp':
		case 'castFromLibraryWhileSearching':
		case 'spaceSculptorSectors':
		case 'commanderPreGameColorChoice':
		case 'countersRemainInNonHiddenZones':
		case 'mayLookAtExiledWithSelf':
		case 'landsCantEnterBattlefield':
			body = k;
			break;
		case 'deckCopyLimit': {
			const lim = t.get<number | 'any'>('limit')!;
			body = { deckCopyLimit: { limit: lim === 'any' ? null : lim } };
			break;
		}
		case 'staticDamagePrevention': {
			const amtRaw = t.get<number | 'all' | 'halfRoundedUp'>('amount')!;
			const amount = typeof amtRaw === 'number' ? { fixed: { n: amtRaw } } : amtRaw;
			const tgtRaw = t.get<any>('target');
			let target: any;
			if (tgtRaw === 'self') target = 'selfObj';
			else if (typeof tgtRaw === 'string') target = tgtRaw;
			else {
				const tt = track(tgtRaw, `${ctx}.target`);
				target = { filter: { filter: translateObjectFilter(tt.get('filter'), interner, `${ctx}.target.filter`) } };
				tt.assertAllConsumed();
			}
			const dby = t.get<string>('dealtByOnly');
			const dbtf = t.get('dealtByTargetFilter');
			const sfRaw = t.get<any>('sourceFilter');
			let source_filter: any = null;
			if (sfRaw !== undefined) {
				if (typeof sfRaw === 'string') source_filter = sfRaw;
				else source_filter = { filter: { filter: translateObjectFilter(sfRaw, interner, `${ctx}.sourceFilter`) } };
			}
			let phantom_counter_removal: any = null;
			const pcr = t.get('phantomCounterRemoval');
			if (pcr !== undefined) {
				const pt = track(pcr, `${ctx}.phantomCounterRemoval`);
				phantom_counter_removal = {
					counter: interner.counter(pt.get<string>('counter')!),
					remove_that_many: pt.get<string>('mode') === 'thatMany',
					require_counter_present: Boolean(pt.get<boolean>('requireCounterPresent'))
				};
				pt.assertAllConsumed();
			}
			let on_prevented: any = null;
			const op = t.get('onPrevented');
			if (op !== undefined) {
				const opt = track(op, `${ctx}.onPrevented`);
				const opk = opt.get<string>('k')!;
				if (opk === 'putPlusCountersPerDamage' || opk === 'shuffleTargetIntoLibrary') {
					on_prevented = opk;
				} else if (opk === 'reflexiveDamageTrigger') {
					on_prevented = {
						reflexiveDamageTrigger: {
							target: translateTargetSpec(opt.get('target'), interner, `${ctx}.onPrevented.target`),
							to_amount: opt.get<string>('toAmount') ?? null
						}
					};
				} else {
					throw new Error(`Unknown StaticOnPrevented k="${opk}" at ${ctx}`);
				}
				opt.assertAllConsumed();
			}
			const pto = t.get<string>('preventTargetOwner');
			body = {
				staticDamagePrevention: {
					combat_only: Boolean(t.get<boolean>('combatOnly')),
					noncombat_only: Boolean(t.get<boolean>('noncombatOnly')),
					amount,
					target,
					also_prevent_dealt_by: Boolean(t.get<boolean>('alsoPreventDealtBy')),
					dealt_by_only: dby === 'self' ? 'selfObj' : (dby ?? null),
					dealt_by_target_filter:
						dbtf !== undefined ? translateObjectFilter(dbtf, interner, `${ctx}.dealtByTargetFilter`) : null,
					source_filter,
					phantom_counter_removal,
					on_prevented,
					prevent_opponent_only: pto === 'opponent'
				}
			};
			break;
		}
		case 'companionCondition':
			body = { companionCondition: { companion: t.get<string>('companionId')! } };
			break;
		case 'offering':
			body = {
				offering: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					quality: t.get<string>('quality')!
				}
			};
			break;
		case 'selfCastRestriction': {
			const cc = t.get('castCondition');
			body = {
				selfCastRestriction: {
					restrictions: t.get<string[]>('restrictions') ?? [],
					cast_condition: cc !== undefined ? translateCondition(cc, interner, `${ctx}.castCondition`) : null,
					x_cant_be_zero: Boolean(t.get<boolean>('xCantBeZero'))
				}
			};
			break;
		}
		case 'loyaltyActivationsPerTurn':
			body = { loyaltyActivationsPerTurn: { max: t.get<number>('max')! } };
			break;
		case 'handVisibility':
			body = { handVisibility: { players: translateRelativeControl(t.get<string>('players')!, `${ctx}.players`) } };
			break;
		case 'retainUnspentMana': {
			const cRaw = t.get<string[] | 'all'>('colors')!;
			const colors = cRaw === 'all' ? 0b0011_1111 : colorMask(cRaw, `${ctx}.colors`);
			body = {
				retainUnspentMana: {
					all_players: t.get<string>('players') === 'all',
					colors,
					convert_to: t.get<string>('convertTo') ?? null
				}
			};
			break;
		}
		case 'offBattlefieldCharacteristics': {
			const f = t.get('filter');
			body = {
				offBattlefieldCharacteristics: {
					zones: zoneMask(t.get('zones'), `${ctx}.zones`),
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.filter`) : null,
					all_players: t.get<string>('who') === 'all',
					add_all_creature_types: Boolean(t.get<boolean>('addAllCreatureTypes')),
					add_chosen_subtype: Boolean(t.get<boolean>('addChosenSubType')),
					add_types: cardTypeMask(t.get('addTypes'), `${ctx}.addTypes`, true),
					add_subtypes: (t.get<string[]>('addSubtypes') ?? []).map((s) => interner.subtype(s)),
					add_chosen_color: Boolean(t.get<boolean>('addChosenColor')),
					add_colors: colorMask(t.get('addColors'), `${ctx}.addColors`)
				}
			};
			break;
		}
		case 'spellGrantKeyword': {
			const ec = t.get<string>('evokeCost');
			body = {
				spellGrantKeyword: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					keywords: (t.get<string[]>('keywords') ?? []).map((kw) => interner.keyword(kw)),
					evoke_cost: ec !== undefined ? translateManaCost(ec) : null,
					cascade_count: t.get<number>('cascadeCount') ?? null,
					param_n: t.get<number>('paramN') ?? null
				}
			};
			break;
		}
		case 'activateAsThoughHaste':
			body = { activateAsThoughHaste: { filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`) } };
			break;
		case 'cantBeTargetedBy': {
			const sf = t.get('sourceFilter');
			body = {
				cantBeTargetedBy: {
					affected: translateAffected(t.get('affected'), interner, `${ctx}.affected`),
					source_filter: sf !== undefined ? translateObjectFilter(sf, interner, `${ctx}.sourceFilter`) : null,
					spells_only: Boolean(t.get<boolean>('spellsOnly')),
					abilities_only: Boolean(t.get<boolean>('abilitiesOnly')),
					opponent_controller_only: Boolean(t.get<boolean>('opponentControllerOnly'))
				}
			};
			break;
		}
		case 'tapForManaMultiplier':
			body = {
				tapForManaMultiplier: {
					factor: t.get<number>('factor')!,
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					all_players: t.get<string>('who') === 'all'
				}
			};
			break;
		case 'manaSpendRestriction':
			body = {
				manaSpendRestriction: {
					scope: t.get<string>('scope')!,
					x_colors: colorMask(t.get('xColors'), `${ctx}.xColors`),
					x_colored_only: Boolean(t.get<boolean>('xColoredOnly')),
					x_max_one_per_color: Boolean(t.get<boolean>('xMaxOnePerColor')),
					source_kind: t.get<string>('sourceKind') ?? null
				}
			};
			break;
		case 'defilerCostReduction':
			body = {
				defilerCostReduction: {
					color: t.get<string>('color')!,
					life_amount: t.get<number>('lifeAmount')!,
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`)
				}
			};
			break;
		case 'firstActivationZeroCost': {
			const ak = t.get<string>('abilityKeyword')!;
			body = {
				firstActivationZeroCost: {
					ability_keyword: ak === 'power-up' ? 'powerUp' : ak,
					during_your_turn_only: Boolean(t.get<boolean>('duringYourTurnOnly'))
				}
			};
			break;
		}
		case 'commanderTaxAsLife':
			body = { commanderTaxAsLife: { life_per_cast: t.get<number>('lifePerCast')! } };
			break;
		case 'staticDamageRedirection':
			body = {
				staticDamageRedirection: {
					include_other_controlled: t.get<string>('from') === 'youAndOtherControlled',
					to_attached: t.get<string>('to') === 'attachedTo'
				}
			};
			break;
		case 'unpreventableDamage': {
			const sf = t.get('sourceFilter');
			body = {
				unpreventableDamage: {
					combat_only: Boolean(t.get<boolean>('combatOnly')),
					source_filter: sf !== undefined ? translateAffected(sf, interner, `${ctx}.sourceFilter`) : null
				}
			};
			break;
		}
		case 'cantHaveCounterType': {
			const ctr = t.get<string>('counter');
			body = {
				cantHaveCounterType: {
					affected: translateAffected(t.get('affected'), interner, `${ctx}.affected`),
					counter: ctr !== undefined ? interner.counter(ctr) : null
				}
			};
			break;
		}
		case 'selfGraveyardKeywordCast':
			body = { selfGraveyardKeywordCast: { keyword: t.get<string>('keyword')! } };
			break;
		case 'grantGraveyardEscape':
			body = {
				grantGraveyardEscape: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					exile_count: t.get<number>('exileCount')!
				}
			};
			break;
		case 'grantGraveyardKeywordAbility': {
			const co = t.get<string>('costOverride');
			body = {
				grantGraveyardKeywordAbility: {
					keyword: t.get<string>('keyword')!,
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					cost_override: co !== undefined ? translateManaCost(co) : null
				}
			};
			break;
		}
		case 'grantHandForetell':
			body = {
				grantHandForetell: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					reduce_generic: t.get<number>('reduceGeneric')!
				}
			};
			break;
		case 'dynamicWardMana':
			body = {
				dynamicWardMana: {
					affected: translateAffected(t.get('affected'), interner, `${ctx}.affected`),
					generic: translateAmount(t.get('generic'), interner, `${ctx}.generic`)
				}
			};
			break;
		case 'cantEnterFromZones': {
			const who = t.get<string>('who');
			body = {
				cantEnterFromZones: {
					filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
					zones: zoneMask(t.get('zones'), `${ctx}.zones`),
					who: who !== undefined ? translateRelativeControl(who, `${ctx}.who`) : null
				}
			};
			break;
		}
		case 'tokenReplacement': {
			const rtRaw = t.get('replacementToken');
			let replacement_token: any = null;
			if (rtRaw !== undefined) {
				const rtt = track(rtRaw, `${ctx}.replacementToken`);
				const isLegendary = Boolean(rtt.get<boolean>('isLegendary'));
				replacement_token = translateTokenSpec(
					{
						name: rtt.get<string>('name'),
						typeLine: rtt.get<string>('typeLine'),
						power: rtt.get<number>('power'),
						toughness: rtt.get<number>('toughness'),
						colors: rtt.get<string[]>('colors'),
						keywords: rtt.get<string[]>('keywords') ?? [],
						legendary: isLegendary
					},
					interner,
					`${ctx}.replacementToken`
				);
				rtt.assertAllConsumed();
			}
			body = {
				tokenReplacement: {
					one_of_each: t.get<string>('mode') === 'oneOfEach',
					match_subtypes: (t.get<string[]>('matchSubtypes') ?? []).map((s) => interner.subtype(s)),
					replacement_token
				}
			};
			break;
		}
		default:
			throw new Error(`Unknown StaticDef k="${k}" at ${ctx}`);
	}

	t.assertAllConsumed();
	return { body, condition };
}

// ---- Effect Step Helpers & Nested Specs -----------------------------------------------------

function translateSelector(raw: any, interner: Interner, ctx: string): any {
	if (raw === 'self') return 'selfObj';
	if (raw === 'attachedTo') return 'attachedTo';
	if (raw === 'eventObject') return 'eventObject';
	if (raw === 'none') return 'none';

	const t = track(raw, ctx);
	const k = t.get<string>('k')!;
	let res: any;
	switch (k) {
		case 'self':
			res = 'selfObj';
			break;
		case 'eventObject':
		case 'attachedTo':
		case 'none':
			res = k;
			break;
		case 'binding':
			res = { binding: { name: t.get<string>('name')! } };
			break;
		case 'target':
			res = { target: { index: t.get<number>('index') ?? 0 } };
			break;
		case 'all':
			res = { all: { filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`) } };
			break;
		case 'player':
			res = { player: { filter: translatePlayerFilter(t.get('filter'), `${ctx}.filter`) } };
			break;
		case 'playerRef':
			res = { playerRef: { player: translatePlayerRef(t.get('ref'), interner, `${ctx}.ref`) } };
			break;
		case 'libraryTop': {
			const p = t.get('player');
			res = { libraryTop: { player: p !== undefined ? translatePlayerRef(p, interner, `${ctx}.player`) : null } };
			break;
		}
		default:
			throw new Error(`Unknown Selector k="${k}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

function translateOptionalSpec(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const chooser = translatePlayerRef(t.get('chooser'), interner, `${ctx}.chooser`);
	const cost = (t.get<any[]>('cost') ?? []).map((c, i) => translateCostDef(c, interner, `${ctx}.cost[${i}]`));
	const mode = t.get<string>('mode') ?? 'doIfPaid';
	t.assertAllConsumed();
	return { chooser, cost, mode };
}

function translateStepGate(
	acc: number | undefined,
	dec: number | undefined,
	condRaw: any,
	interner: Interner,
	ctx: string
): any {
	const hasAcc = acc !== undefined;
	const hasDec = dec !== undefined;
	const hasCond = condRaw !== undefined;
	const count = (hasAcc ? 1 : 0) + (hasDec ? 1 : 0) + (hasCond ? 1 : 0);
	if (count === 0) return null;
	if (count === 1) {
		if (hasAcc) return { ifPrecedingAccepted: { step_index: acc! } };
		if (hasDec) return { ifPrecedingDeclined: { step_index: dec! } };
		return { condition: { condition: translateCondition(condRaw, interner, `${ctx}.condition`) } };
	}
	return {
		combined: {
			if_preceding_accepted: acc ?? null,
			if_preceding_declined: dec ?? null,
			condition: hasCond ? translateCondition(condRaw, interner, `${ctx}.condition`) : null
		}
	};
}

function emptySelectionMod(): any {
	return { choice_count: null, up_to: false, at_random: false, filter: null, chooser: null };
}

function extractSelectionMod(pt: KeyTracker | null, interner: Interner, ctx: string): any {
	if (!pt) return emptySelectionMod();
	const cc = pt.get('choiceCount');
	const upTo = pt.get<boolean>('upTo');
	const atRandom = pt.get<boolean>('atRandom');
	const mf = pt.get('moveFilter');
	const co = pt.get<string>('chooserOverride');
	return {
		choice_count: cc !== undefined ? translateAmount(cc, interner, `${ctx}.choiceCount`) : null,
		up_to: Boolean(upTo),
		at_random: Boolean(atRandom),
		filter: mf !== undefined ? translateObjectFilter(mf, interner, `${ctx}.moveFilter`) : null,
		chooser: co ?? null
	};
}

function translateTokenSpec(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const name = t.get<string>('name');
	if (typeof name !== 'string' || name.length === 0) {
		throw new Error(`Invalid or missing TokenSpec.name=${JSON.stringify(name)} at ${ctx}`);
	}
	const power = t.get<number>('power');
	if (typeof power !== 'number' || !Number.isInteger(power)) {
		throw new Error(`Invalid or missing TokenSpec.power=${JSON.stringify(power)} at ${ctx}`);
	}
	const toughness = t.get<number>('toughness');
	if (typeof toughness !== 'number' || !Number.isInteger(toughness)) {
		throw new Error(`Invalid or missing TokenSpec.toughness=${JSON.stringify(toughness)} at ${ctx}`);
	}
	const colors = colorMask(t.get<string[]>('colors'), `${ctx}.colors`);
	const typeLineRaw = t.get<string>('typeLine');
	if (typeof typeLineRaw !== 'string' || typeLineRaw.trim().length === 0) {
		throw new Error(`Invalid or missing TokenSpec.typeLine=${JSON.stringify(typeLineRaw)} at ${ctx}`);
	}
	const type_line = typeLineRaw;
	const keywords = (t.get<string[]>('keywords') ?? []).map((kw) => interner.keyword(kw));
	const tapped = Boolean(t.get<boolean>('tapped'));
	const quoted_abilities = t.get<string[]>('quotedAbilities') ?? [];
	const legendary = Boolean(t.get<boolean>('legendary'));
	t.assertAllConsumed();

	// Parse typeLine into CardTypeMask, SupertypeMask, SubtypeId[]
	const [left, right = ''] = type_line.split(/\s+—\s+/);
	const words = left.split(/\s+/).filter(Boolean);
	let types = 0;
	let supertypes = legendary ? SUPERTYPE_BITS.legendary : 0;
	for (const w of words) {
		const low = w.toLowerCase();
		if (low === 'token') continue;
		if (SUPERTYPE_BITS[low] !== undefined) supertypes |= supertypeMask([w], `${ctx}.typeLine`);
		else types |= cardTypeMask([w], `${ctx}.typeLine`);
	}
	const subtypes: number[] = [];
	for (const m of right.matchAll(/Time\s+Lord|\S+/gi)) {
		const sub = /^time\s+lord$/i.test(m[0]) ? 'Time Lord' : m[0];
		subtypes.push(interner.subtype(sub));
	}

	return {
		name,
		power,
		toughness,
		colors,
		types,
		supertypes,
		subtypes,
		type_line,
		keywords,
		tapped,
		quoted_abilities,
		legendary
	};
}

function translateCopyMod(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const sc = t.get<string[]>('setColors');
	const st = t.get<string[]>('setTypes');
	const ssub = t.get<string[]>('setSubtypes');
	const hpt = t.get('halvePT');
	let halve_pt: string | null = null;
	if (hpt !== undefined) {
		const ht = track(hpt, `${ctx}.halvePT`);
		halve_pt = ht.get<string>('round')!;
		ht.assertAllConsumed();
	}
	let additional_counters: any = null;
	const ac = t.get('additionalCounters');
	if (ac !== undefined) {
		const act = track(ac, `${ctx}.additionalCounters`);
		additional_counters = [
			interner.counter(act.get<string>('counter')!),
			translateAmount(act.get('amount'), interner, `${ctx}.additionalCounters.amount`)
		];
		act.assertAllConsumed();
	}
	let conditional_counters: any = null;
	const cc = t.get('conditionalCounters');
	if (cc !== undefined) {
		const cct = track(cc, `${ctx}.conditionalCounters`);
		conditional_counters = {
			condition: translateCondition(cct.get('condition'), interner, `${ctx}.conditionalCounters.condition`),
			counter: interner.counter(cct.get<string>('counter')!),
			count: cct.get<number>('count')!
		};
		cct.assertAllConsumed();
	}
	const conditional_type_counters = ((t.get<any[]>('conditionalTypeCounters') ?? []) as any[]).map((ctc, i) => {
		const ct = track(ctc, `${ctx}.conditionalTypeCounters[${i}]`);
		const item = {
			card_type: cardTypeMask([ct.get<string>('type')!], `${ctx}.conditionalTypeCounters[${i}].type`, true),
			counter: interner.counter(ct.get<string>('counter')!),
			count: ct.get<number>('count')!
		};
		ct.assertAllConsumed();
		return item;
	});

	const out = {
		name: t.get<string>('name') ?? null,
		keep_self_name: Boolean(t.get<boolean>('keepSelfName')),
		override_name: t.get<string>('overrideName') ?? null,
		power: t.get<number>('power') ?? null,
		toughness: t.get<number>('toughness') ?? null,
		set_colors: sc !== undefined ? colorMask(sc, `${ctx}.setColors`) : null,
		add_colors: colorMask(t.get<string[]>('addColors'), `${ctx}.addColors`),
		add_types: cardTypeMask(t.get<string[]>('addTypes'), `${ctx}.addTypes`, true),
		set_types: st !== undefined ? cardTypeMask(st, `${ctx}.setTypes`, true) : null,
		add_subtypes: (t.get<string[]>('addSubtypes') ?? []).map((s) => interner.subtype(s)),
		set_subtypes: ssub !== undefined ? ssub.map((s) => interner.subtype(s)) : null,
		add_supertypes: supertypeMask(t.get<string[]>('addSupertypes'), `${ctx}.addSupertypes`, true),
		remove_supertypes: supertypeMask(t.get<string[]>('removeSupertypes'), `${ctx}.removeSupertypes`, true),
		add_keywords: (t.get<string[]>('addKeywords') ?? []).map((kw) => interner.keyword(kw)),
		no_mana_cost: Boolean(t.get<boolean>('noManaCost')),
		added_ability_texts: t.get<string[]>('addedAbilityTexts') ?? [],
		halve_pt,
		keep_this_ability: Boolean(t.get<boolean>('keepThisAbility')),
		additional_counters,
		conditional_counters,
		conditional_type_counters
	};
	t.assertAllConsumed();
	return out;
}

function translatePreventSpec(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const fs = t.get('fromSource');
	let on_prevented: any = null;
	const op = t.get('onPrevented');
	if (op !== undefined) {
		const opt = track(op, `${ctx}.onPrevented`);
		const ctr = opt.get<string>('counter');
		const rec = opt.get('recipient');
		on_prevented = {
			kind: opt.get<string>('kind')!,
			counter: ctr !== undefined ? interner.counter(ctr) : null,
			recipient: rec !== undefined ? translateSelector(rec, interner, `${ctx}.onPrevented.recipient`) : null
		};
		opt.assertAllConsumed();
	}
	let on_prevented_creature: string | null = null;
	const opc = t.get('onPreventedCreature');
	if (opc !== undefined) {
		const opct = track(opc, `${ctx}.onPreventedCreature`);
		opct.get('kind');
		on_prevented_creature = opct.get<string>('to')!;
		opct.assertAllConsumed();
	}
	let on_prevented_noncreature: string | null = null;
	const opnc = t.get('onPreventedNoncreature');
	if (opnc !== undefined) {
		const opnct = track(opnc, `${ctx}.onPreventedNoncreature`);
		opnct.get('kind');
		on_prevented_noncreature = opnct.get<string>('to')!;
		opnct.assertAllConsumed();
	}

	const out = {
		mode: t.get<string>('mode')!,
		combat_only: Boolean(t.get<boolean>('combatOnly')),
		scope: t.get<string>('scope')!,
		from_source: fs !== undefined ? translateSelector(fs, interner, `${ctx}.fromSource`) : null,
		also_prevent_dealt_by_subject: Boolean(t.get<boolean>('alsoPreventDealtBySubject')),
		choose_source: Boolean(t.get<boolean>('chooseSource')),
		next_damage_event_only: Boolean(t.get<boolean>('nextDamageEventOnly')),
		on_prevented,
		redirect_to: t.get<string>('redirectTo') ?? null,
		redirect_source_color_filter: colorMask(t.get<string[]>('redirectSourceColorFilter'), `${ctx}.redirectSourceColorFilter`),
		redirect_source_kind: t.get<string>('redirectSourceKind') ?? null,
		min_life_floor: t.get<number>('minLifeFloor') ?? null,
		all_damage_to_you_and_perms: Boolean(t.get<boolean>('allDamageToYouAndPerms')),
		you_and_planeswalkers_you_control: Boolean(t.get<boolean>('youAndPlaneswalkersYouControl')),
		from_sources_you_dont_control: Boolean(t.get<boolean>('fromSourcesYouDontControl')),
		from_source_colors: colorMask(t.get<string[]>('fromSourceColors'), `${ctx}.fromSourceColors`),
		from_source_not_subtypes: (t.get<string[]>('fromSourceNotSubtypes') ?? []).map((s) => interner.subtype(s)),
		on_prevented_creature,
		on_prevented_noncreature,
		on_prevented_to_damage_source_controller: Boolean(t.get<boolean>('onPreventedToDamageSourceController'))
	};
	t.assertAllConsumed();
	return out;
}

function translatePlayFromExileSpec(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const alt = t.get<string>('alternativeManaCost');
	const tmm = t.get('totalMaxMv');
	const out = {
		duration: t.get<string>('duration')!,
		spend_mana_as_any_color: Boolean(t.get<boolean>('spendManaAsAnyColor')),
		spells_only: Boolean(t.get<boolean>('spellsOnly')),
		without_paying_mana_cost: Boolean(t.get<boolean>('withoutPayingManaCost')),
		alternative_mana_cost: alt !== undefined ? translateManaCost(alt) : null,
		pay_life_equal_mana_value: Boolean(t.get<boolean>('payLifeEqualManaValue')),
		cost_reduction_generic: t.get<number>('costReductionGeneric') ?? null,
		plotted: Boolean(t.get<boolean>('plotted')),
		total_max_mv: tmm !== undefined ? translateAmount(tmm, interner, `${ctx}.totalMaxMv`) : null
	};
	t.assertAllConsumed();
	return out;
}

function translateDigSpec(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const kf = t.get('keepFilter');
	const kap = t.get('keepAttackingPlayer');
	const uf = t.get('untilFilter');
	const kmmv = t.get('keepMaxManaValue');
	const pfe = t.get('playFromExile');
	const restOrder = t.get<string>('restOrder');
	const restRandom = Boolean(t.get<boolean>('restRandom')) || restOrder === 'random';
	const chooseMode = t.get<string>('chooseMode');
	if (chooseMode !== undefined && chooseMode !== 'oneOfExiled') {
		throw new Error(`Unknown dig.chooseMode "${chooseMode}" at ${ctx}`);
	}

	const partitions = ((t.get<any[]>('partitions') ?? []) as any[]).map((part, i) => {
		const pt = track(part, `${ctx}.partitions[${i}]`);
		const rawTo = pt.get<string>('to')!;
		const to_hand = rawTo === 'hand';
		const item = {
			count: pt.get<number>('count')!,
			to: to_hand ? 'libraryBottom' : rawTo,
			to_hand,
			playable_this_turn: Boolean(pt.get<boolean>('playableThisTurn'))
		};
		pt.assertAllConsumed();
		return item;
	});

	const destination_buckets = ((t.get<any[]>('destinationBuckets') ?? []) as any[]).map((b, i) => {
		const bt = track(b, `${ctx}.destinationBuckets[${i}]`);
		const item = {
			filter: translateObjectFilter(bt.get('filter'), interner, `${ctx}.destinationBuckets[${i}].filter`),
			destination: bt.get<string>('destination')!,
			tapped: Boolean(bt.get<boolean>('tapped'))
		};
		bt.assertAllConsumed();
		return item;
	});

	const out = {
		keep: t.get<number>('keep')!,
		up_to: Boolean(t.get<boolean>('upTo')),
		keep_filter: kf !== undefined ? translateObjectFilter(kf, interner, `${ctx}.keepFilter`) : null,
		keep_all_matching: Boolean(t.get<boolean>('keepAllMatching')),
		keep_label: t.get<string>('keepLabel') ?? null,
		keep_to: t.get<string>('keepTo')!,
		keep_tapped: Boolean(t.get<boolean>('keepTapped')),
		keep_attacking: Boolean(t.get<boolean>('keepAttacking')),
		keep_attacking_player: kap !== undefined ? translatePlayerRef(kap, interner, `${ctx}.keepAttackingPlayer`) : null,
		reveal_all: Boolean(t.get<boolean>('revealAll')),
		reveal_kept: Boolean(t.get<boolean>('revealKept')),
		rest: t.get<string>('rest')!,
		rest_random: restRandom,
		rest_order: restOrder ?? null,
		until_filter: uf !== undefined ? translateObjectFilter(uf, interner, `${ctx}.untilFilter`) : null,
		rest_to_hand: Boolean(t.get<boolean>('restToHand')),
		shuffle_rest: Boolean(t.get<boolean>('shuffleRest')),
		keep_max_mana_value: kmmv !== undefined ? translateAmount(kmmv, interner, `${ctx}.keepMaxManaValue`) : null,
		keep_max_mv_strict_lt: Boolean(t.get<boolean>('keepMaxMvStrictLt')),
		choose_one_of_exiled: chooseMode === 'oneOfExiled',
		play_from_exile: pfe !== undefined ? translatePlayFromExileSpec(pfe, interner, `${ctx}.playFromExile`) : null,
		partitions,
		destination_buckets
	};
	t.assertAllConsumed();
	return out;
}

function translateSearchSpec(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const sp = t.get('searchedPlayer');
	const destinations = ((t.get<any[]>('destinations') ?? []) as any[]).map((d, i) => {
		const dt = track(d, `${ctx}.destinations[${i}]`);
		const item = {
			zone: dt.get<string>('zone')!,
			tapped: Boolean(dt.get<boolean>('tapped')),
			on_top: Boolean(dt.get<boolean>('onTop'))
		};
		dt.assertAllConsumed();
		return item;
	});
	const out = {
		filter: translateObjectFilter(t.get('filter'), interner, `${ctx}.filter`),
		count: t.get<number>('count')!,
		up_to: Boolean(t.get<boolean>('upTo')),
		stated_quality: Boolean(t.get<boolean>('statedQuality')),
		destinations,
		reveal: Boolean(t.get<boolean>('reveal')),
		description: t.get<string>('description') ?? null,
		zones: zoneMask(t.get('zones'), `${ctx}.zones`),
		different_names: Boolean(t.get<boolean>('differentNames')),
		shuffle_only_if_library: Boolean(t.get<boolean>('shuffleOnlyIfLibrary')),
		searched_player: sp !== undefined ? translatePlayerRef(sp, interner, `${ctx}.searchedPlayer`) : null,
		cast_free: Boolean(t.get<boolean>('castFree')),
		target_controller_as_actor: Boolean(t.get<boolean>('targetControllerAsActor'))
	};
	t.assertAllConsumed();
	return out;
}

function translateReflexiveTrigger(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const modalRaw = t.get('modal');
	const ofRaw = t.get('objectFilter');
	const out = {
		targets: (t.get<any[]>('targets') ?? []).map((tg, i) => translateTargetSpec(tg, interner, `${ctx}.targets[${i}]`)),
		effect: (t.get<any[]>('effect') ?? []).map((st, i) => translateEffectStep(st, interner, `${ctx}.effect[${i}]`)),
		modal: modalRaw !== undefined ? translateModalDef(modalRaw, interner, `${ctx}.modal`) : null,
		text: t.get<string>('text') ?? null,
		event_filter: t.get<string>('eventFilter') ?? null,
		object_filter: ofRaw !== undefined ? translateObjectFilter(ofRaw, interner, `${ctx}.objectFilter`) : null
	};
	t.assertAllConsumed();
	return out;
}

function translateManaProduction(pt: KeyTracker, interner: Interner, ctx: string): any {
	if (pt.has('addManaChosenColorAmount')) {
		const mcc = pt.get<any>('manaCombinationColors');
		if (mcc !== undefined && mcc !== 'any') {
			throw new Error(`Unexpected manaCombinationColors=${JSON.stringify(mcc)} alongside addManaChosenColorAmount at ${ctx}`);
		}
		return {
			chosenColorAmount: {
				amount: translateAmount(pt.get('addManaChosenColorAmount'), interner, `${ctx}.addManaChosenColorAmount`)
			}
		};
	}
	if (pt.has('addManaFromExiledColors')) {
		pt.get('addManaFromExiledColors');
		return 'fromExiledColors';
	}
	if (pt.has('addManaPerColorControlled')) {
		pt.get('addManaPerColorControlled');
		return 'perColorControlled';
	}
	if (pt.has('addManaLandProducedTypes')) {
		pt.get('addManaLandProducedTypes');
		return 'landProducedTypes';
	}
	if (pt.has('manaFromProducedEvent')) {
		pt.get('manaFromProducedEvent');
		return 'fromProducedEvent';
	}
	if (pt.has('manaOrChosenColor')) {
		const mc = pt.get<any>('manaChoice');
		if (mc !== undefined && mc !== 'chosenColor') {
			throw new Error(`Unexpected manaChoice=${JSON.stringify(mc)} alongside manaOrChosenColor at ${ctx}`);
		}
		return { orChosenColor: { colors: colorMask(pt.get<string[]>('manaOrChosenColor'), `${ctx}.manaOrChosenColor`) } };
	}
	if (pt.has('manaWithChosenColor')) {
		const mc = pt.get<any>('manaChoice');
		if (mc !== undefined && mc !== 'chosenColor') {
			throw new Error(`Unexpected manaChoice=${JSON.stringify(mc)} alongside manaWithChosenColor at ${ctx}`);
		}
		return { withChosenColor: { colors: colorMask(pt.get<string[]>('manaWithChosenColor'), `${ctx}.manaWithChosenColor`) } };
	}
	if (pt.has('mana')) {
		return { fixed: { symbols: pt.get<string[]>('mana')! } };
	}
	if (pt.has('manaChoice')) {
		const mc = pt.get<string | string[]>('manaChoice')!;
		if (Array.isArray(mc)) {
			return { choice: { kind: 'colors', colors: colorMask(mc, `${ctx}.manaChoice`) } };
		}
		return { choice: { kind: mc, colors: 0 } };
	}
	if (pt.has('manaBundles')) {
		return { bundles: { options: pt.get<string[][]>('manaBundles')! } };
	}
	if (pt.has('manaCombinationColors')) {
		const mcc = pt.get<string[] | 'any'>('manaCombinationColors')!;
		if (mcc === 'any') return { combination: { any_color: true, colors: 0 } };
		return { combination: { any_color: false, colors: colorMask(mcc, `${ctx}.manaCombinationColors`) } };
	}
	throw new Error(`addMana missing ManaProduction field at ${ctx}`);
}

// ---- EffectOp & EffectStep (all 127 verbs) --------------------------------------------------

function translateEffectOp(
	verb: string,
	pt: KeyTracker | null,
	delayedRaw: any,
	interner: Interner,
	ctx: string
): any {
	if (delayedRaw !== undefined && verb !== 'delayedTrigger' && verb !== 'addMana') {
		throw new Error(`Unexpected step.delayed on non-delayedTrigger verb "${verb}" at ${ctx}`);
	}

	switch (verb) {
		// ---- Unit variants ----
		case 'scry':
		case 'surveil':
		case 'investigate':
		case 'mill':
		case 'loseLife':
		case 'proliferate':
		case 'extraTurn':
		case 'skipTurn':
		case 'extraCombatPhase':
		case 'skipCombatPhase':
		case 'endCombatPhase':
		case 'suspendTick':
		case 'suspendCast':
		case 'tapOrUntap':
		case 'transform':
		case 'flip':
		case 'convert':
		case 'explore':
		case 'regenerate':
		case 'cantRegenerate':
		case 'payCost':
		case 'gainEnergy':
		case 'becomeMonarch':
		case 'saddle':
		case 'exert':
		case 'populate':
		case 'manifest':
		case 'cloak':
		case 'manifestDread':
		case 'monstrosity':
		case 'bolster':
		case 'adapt':
		case 'discover':
		case 'clash':
		case 'detain':
		case 'collectEvidence':
		case 'forage':
		case 'endure':
		case 'timeTravel':
		case 'blight':
		case 'fateseal':
		case 'takeInitiative':
		case 'temptWithRing':
		case 'earthbend':
		case 'airbend':
		case 'learn':
		case 'prepare':
		case 'unprepare':
		case 'increaseSpeed':
		case 'harness':
		case 'removeFromCombat':
		case 'reselectAttackTarget':
		case 'empowerJace':
		case 'assimilate':
		case 'recruit':
		case 'heal':
		case 'solveCase':
			return verb;

		// ---- Parameterized variants ----
		case 'destroy': {
			const select = extractSelectionMod(pt, interner, ctx);
			return {
				destroy: {
					cant_be_regenerated: Boolean(pt?.get<boolean>('cantBeRegenerated')),
					select
				}
			};
		}
		case 'exile': {
			const select = extractSelectionMod(pt, interner, ctx);
			const ewc = pt?.get('exileWithCounters');
			let exile_with_counters: [number, number] | null = null;
			if (ewc !== undefined) {
				const ewct = track(ewc, `${ctx}.exileWithCounters`);
				exile_with_counters = [interner.counter(ewct.get<string>('counter')!), ewct.get<number>('count')!];
				ewct.assertAllConsumed();
			}
			return {
				exile: {
					select,
					duration: pt?.get<string>('duration') ?? null,
					until_source_leaves: Boolean(pt?.get<boolean>('untilSourceLeaves')),
					until_opponent_becomes_monarch: Boolean(pt?.get<boolean>('untilOpponentBecomesMonarch')),
					exile_all_except_bottom: Boolean(pt?.get<boolean>('exileAllExceptBottom')),
					face_down: Boolean(pt?.get<boolean>('faceDown')),
					look_only: Boolean(pt?.get<boolean>('lookOnly')),
					exile_with_counters
				}
			};
		}
		case 'bounce':
			return { bounce: { select: extractSelectionMod(pt, interner, ctx) } };
		case 'move': {
			const select = extractSelectionMod(pt, interner, ctx);
			const wc = pt?.get('withCounters');
			let with_counters: [number, number] | null = null;
			if (wc !== undefined) {
				const wct = track(wc, `${ctx}.withCounters`);
				with_counters = [interner.counter(wct.get<string>('counter')!), wct.get<number>('count')!];
				wct.assertAllConsumed();
			}
			const ats = pt?.get('attachedToSelector');
			const cond = pt?.get('condition');
			return {
				move: {
					from: pt?.get<string>('from') ?? null,
					to: pt?.get<string>('to') ?? null,
					select,
					tapped: Boolean(pt?.get<boolean>('tapped')),
					under_your_control: Boolean(pt?.get<boolean>('underYourControl')),
					topmost_only: Boolean(pt?.get<boolean>('topmostOnly')),
					may_shuffle: Boolean(pt?.get<boolean>('mayShuffle')),
					position: pt?.get<string>('position') ?? null,
					from_top: pt?.get<number>('fromTop') ?? null,
					library_choice_by: pt?.get<string>('libraryChoiceBy') ?? null,
					random_order: Boolean(pt?.get<boolean>('randomOrder')),
					entered_transformed: Boolean(pt?.get<boolean>('enteredTransformed')),
					entered_flipped: Boolean(pt?.get<boolean>('enteredFlipped')),
					enters_tapped_and_attacking: Boolean(pt?.get<boolean>('entersTappedAndAttacking')),
					as_enchantment_only: Boolean(pt?.get<boolean>('asEnchantmentOnly')),
					unearth: Boolean(pt?.get<boolean>('unearth')),
					with_counters,
					attached_to: ats !== undefined ? translateSelector(ats, interner, `${ctx}.attachedToSelector`) : null,
					condition: cond !== undefined ? translateCondition(cond, interner, `${ctx}.condition`) : null,
					choose_at_random_from_exiled_with_self: Boolean(pt?.get<boolean>('chooseAtRandomFromExiledWithSelf')),
					leave_chosen_in_graveyard_rest_to_hand: Boolean(pt?.get<boolean>('leaveChosenInGraveyardRestToHand')),
					split_exiled_cost_cards_to_bottom_and_battlefield: Boolean(
						pt?.get<boolean>('splitExiledCostCardsToBottomAndBattlefield')
					)
				}
			};
		}
		case 'draw':
			return {
				draw: {
					up_to: Boolean(pt?.get<boolean>('upTo')),
					reveal_drawn: Boolean(pt?.get<boolean>('revealDrawn'))
				}
			};
		case 'lookAndReorder':
			return { lookAndReorder: { may_shuffle: Boolean(pt?.get<boolean>('mayShuffle')) } };
		case 'damage': {
			const ds = pt?.get('damageSource');
			const adp = pt?.get('alsoDamagePlayers');
			const opw = pt?.get('orPlaneswalkerControlledBy');
			const ecdd = pt?.get('eachCreatureDealsDamage');
			let each_creature_deals: any = null;
			if (ecdd !== undefined) {
				const et = track(ecdd, `${ctx}.eachCreatureDealsDamage`);
				const amt = et.get<any>('amount');
				each_creature_deals = {
					filter: translateObjectFilter(et.get('filter'), interner, `${ctx}.eachCreatureDealsDamage.filter`),
					to_controller: et.get<string>('to') === 'controller',
					amount: amt === 'power' ? null : translateAmount(amt, interner, `${ctx}.eachCreatureDealsDamage.amount`)
				};
				et.assertAllConsumed();
			}
			return {
				damage: {
					source: ds !== undefined ? translateSelector(ds, interner, `${ctx}.damageSource`) : null,
					also_players: adp !== undefined ? translatePlayerFilter(adp, `${ctx}.alsoDamagePlayers`) : null,
					divided: Boolean(pt?.get<boolean>('divided')),
					excess_to_controller: Boolean(pt?.get<boolean>('excessDamageToController')),
					excess_to_controller_if_trample: Boolean(pt?.get<boolean>('excessDamageToControllerIfTrample')),
					or_planeswalker_controlled_by:
						opw !== undefined ? translatePlayerRef(opw, interner, `${ctx}.orPlaneswalkerControlledBy`) : null,
					damage_attacked_target_by_self: Boolean(pt?.get<boolean>('damageAttackedTargetBySelf')),
					soulfire_exile_damage_per_target: Boolean(pt?.get<boolean>('soulfireExileDamagePerTarget')),
					each_creature_deals
				}
			};
		}
		case 'gainLife':
			return { gainLife: { set_life_total: Boolean(pt?.get<boolean>('setLifeTotal')) } };
		case 'createToken': {
			const tok = pt?.get('token');
			const dyn = pt?.get('dynamicTokenPT');
			let dynamic_pt: any = null;
			if (dyn !== undefined) {
				const dt = track(dyn, `${ctx}.dynamicTokenPT`);
				dynamic_pt = [
					translateAmount(dt.get('power'), interner, `${ctx}.dynamicTokenPT.power`),
					translateAmount(dt.get('toughness'), interner, `${ctx}.dynamicTokenPT.toughness`)
				];
				dt.assertAllConsumed();
			}
			return {
				createToken: {
					token: tok !== undefined ? translateTokenSpec(tok, interner, `${ctx}.token`) : null,
					dynamic_pt,
					tapped_and_attacking: Boolean(pt?.get<boolean>('tappedAndAttacking')),
					per_opponent_tapped_attacking: pt?.get<string>('perOpponentTappedAttacking') ?? null,
					multiply_by_opponents_did_this_way: Boolean(pt?.get<boolean>('multiplyByOpponentsDidThisWay')),
					benthic_anomaly_clone: Boolean(pt?.get<boolean>('benthicAnomalyClone'))
				}
			};
		}
		case 'copyPermanent': {
			const select = extractSelectionMod(pt, interner, ctx);
			const notLeg = Boolean(pt?.get<boolean>('notLegendary')) || Boolean(pt?.get<boolean>('nonLegendary'));
			const cm = pt?.get('copyMod');
			const ept = pt?.get('exceptPT');
			let except_pt: [number, number] | null = null;
			if (ept !== undefined) {
				const eptt = track(ept, `${ctx}.exceptPT`);
				except_pt = [eptt.get<number>('power')!, eptt.get<number>('toughness')!];
				eptt.assertAllConsumed();
			}
			return {
				copyPermanent: {
					select,
					not_legendary: notLeg,
					tapped: Boolean(pt?.get<boolean>('tapped')),
					tapped_and_attacking: Boolean(pt?.get<boolean>('tappedAndAttacking')),
					per_opponent_tapped_attacking: pt?.get<string>('perOpponentTappedAttacking') ?? null,
					copy_mod: cm !== undefined ? translateCopyMod(cm, interner, `${ctx}.copyMod`) : null,
					except_pt
				}
			};
		}
		case 'copySpell': {
			const cnt = pt?.get('count');
			return {
				copySpell: {
					count: cnt !== undefined ? translateAmount(cnt, interner, `${ctx}.count`) : null,
					may_choose_new_targets: Boolean(pt?.get<boolean>('mayChooseNewTargets')),
					non_legendary: Boolean(pt?.get<boolean>('nonLegendary')),
					except_colors: colorMask(pt?.get<string[]>('exceptColors'), `${ctx}.exceptColors`),
					copy_event_ability: Boolean(pt?.get<boolean>('copyEventAbility')),
					copy_per_sacrificed_cost: Boolean(pt?.get<boolean>('copySpellPerSacrificedCost')),
					copy_all_controlled_spells_and_other_abilities: Boolean(
						pt?.get<boolean>('copyAllControlledSpellsAndOtherAbilities')
					)
				}
			};
		}
		case 'putCounters': {
			const select = extractSelectionMod(pt, interner, ctx);
			const ctr = pt?.get<string>('counter');
			const mc = (pt?.get<any[]>('multiCounters') ?? []).map((m, i) => {
				const mt = track(m, `${ctx}.multiCounters[${i}]`);
				const pair = [
					interner.counter(mt.get<string>('counter')!),
					translateAmount(mt.get('count'), interner, `${ctx}.multiCounters[${i}].count`)
				];
				mt.assertAllConsumed();
				return pair;
			});
			const ccf = pt?.get('copyCountersFrom');
			const ccot = pt?.get('conditionalCounterOnType');
			let conditional_counter_on_type: [number, number, boolean] | null = null;
			if (ccot !== undefined) {
				const ct = track(ccot, `${ctx}.conditionalCounterOnType`);
				conditional_counter_on_type = [
					interner.counter(ct.get<string>('creatureCounter')!),
					interner.counter(ct.get<string>('planeswalkerCounter')!),
					Boolean(ct.get<boolean>('playerChooses'))
				];
				ct.assertAllConsumed();
			}
			return {
				putCounters: {
					counter: ctr !== undefined ? interner.counter(ctr) : null,
					multi_counters: mc,
					select,
					divided: Boolean(pt?.get<boolean>('divided')),
					allow_exile_counters: Boolean(pt?.get<boolean>('allowExileCounters')),
					remove_instead_of_add: Boolean(pt?.get<boolean>('removeInsteadOfAdd')),
					copy_counters_from: ccf !== undefined ? translateSelector(ccf, interner, `${ctx}.copyCountersFrom`) : null,
					choose_counter_on_subject_and_add_one: Boolean(pt?.get<boolean>('chooseCounterOnSubjectAndAddOne')),
					conditional_counter_on_type,
					cast_bolas_bonus_loyalty: Boolean(pt?.get<boolean>('castBolasBonusLoyalty'))
				}
			};
		}
		case 'removeCounters': {
			const ctr = pt?.get<string>('counter');
			return {
				removeCounters: {
					counter: ctr !== undefined ? interner.counter(ctr) : null,
					up_to: Boolean(pt?.get<boolean>('upTo')),
					if_unable_sacrifice_self: Boolean(pt?.get<boolean>('ifUnableSacrificeSelf')),
					remove_all_from_target_or_player: Boolean(pt?.get<boolean>('removeAllCountersFromTargetOrPlayer'))
				}
			};
		}
		case 'moveCounters': {
			const ctr = pt?.get<string>('counter');
			const tf = pt?.get('toFilter');
			const mcs = pt?.get('moveCounterSpec');
			let spec: any = null;
			if (mcs !== undefined) {
				const mt = track(mcs, `${ctx}.moveCounterSpec`);
				spec = {
					from: translateSelector(mt.get('from'), interner, `${ctx}.moveCounterSpec.from`),
					counter: translateCounterTarget(mt.get<string>('counter')!, interner),
					all: Boolean(mt.get<boolean>('all')),
					up_to: Boolean(mt.get<boolean>('upTo')),
					each_kind_not_on_dest: Boolean(mt.get<boolean>('eachKindNotOnDest')),
					one_or_more: Boolean(mt.get<boolean>('oneOrMore')),
					from_any_permanents: Boolean(mt.get<boolean>('fromAnyPermanents')),
					choose_kind_on_permanent: Boolean(mt.get<boolean>('chooseKindOnPermanent')),
					put_or_remove_kind: Boolean(mt.get<boolean>('putOrRemoveKind')),
					any_number: Boolean(mt.get<boolean>('anyNumber'))
				};
				mt.assertAllConsumed();
			}
			return {
				moveCounters: {
					counter: ctr !== undefined ? interner.counter(ctr) : null,
					to_filter: tf !== undefined ? translateObjectFilter(tf, interner, `${ctx}.toFilter`) : null,
					spec
				}
			};
		}
		case 'putPlayerCounters':
			return { putPlayerCounters: { counter: pt!.get<string>('playerCounter')! } };
		case 'search':
			return {
				search: {
					spec: translateSearchSpec(pt!.get('search'), interner, `${ctx}.search`),
					tapped: Boolean(pt?.get<boolean>('tapped'))
				}
			};
		case 'pump': {
			const tough = pt?.get('toughness');
			const choices = (pt?.get<any[]>('pumpChoices') ?? []).map((c, i) => {
				const ct = track(c, `${ctx}.pumpChoices[${i}]`);
				const pair = [ct.get<number>('power')!, ct.get<number>('toughness')!];
				ct.assertAllConsumed();
				return pair;
			});
			return {
				pump: {
					toughness: tough !== undefined ? translateAmount(tough, interner, `${ctx}.toughness`) : null,
					duration: pt?.get<string>('duration') ?? null,
					pump_choices: choices
				}
			};
		}
		case 'grant': {
			const payAny = pt?.get<string>('payAnyManaForDamage');
			return {
				grant: {
					keywords: (pt?.get<string[]>('keywords') ?? []).map((kw) => interner.keyword(kw)),
					remove_keywords: (pt?.get<string[]>('removeKeywords') ?? []).map((kw) => interner.keyword(kw)),
					cant_have_or_gain: Boolean(pt?.get<boolean>('cantHaveOrGain')),
					duration: pt?.get<string>('duration') ?? null,
					granted_ability_texts: pt?.get<string[]>('grantedAbilityTexts') ?? [],
					choose_keyword_options: (pt?.get<string[]>('chooseKeywordOptions') ?? []).map((kw) => interner.keyword(kw)),
					choose_lose_keyword_options: (pt?.get<string[]>('chooseLoseKeywordOptions') ?? []).map((kw) =>
						interner.keyword(kw)
					),
					choose_protection_color: Boolean(pt?.get<boolean>('chooseProtectionColor')),
					remove_all_abilities: Boolean(pt?.get<boolean>('removeAllAbilities')),
					can_attack_no_defender: Boolean(pt?.get<boolean>('canAttackNoDefender')),
					must_attack_this_turn: Boolean(pt?.get<boolean>('mustAttackThisTurn')),
					must_be_blocked_this_turn: Boolean(pt?.get<boolean>('mustBeBlockedThisTurn')),
					must_block_this_turn: Boolean(pt?.get<boolean>('mustBlockThisTurn')),
					must_block_self_this_turn: Boolean(pt?.get<boolean>('mustBlockSelfThisTurn')),
					cant_block_self_this_turn: Boolean(pt?.get<boolean>('cantBlockSelfThisTurn')),
					cant_be_blocked_by_opponents_creatures: Boolean(pt?.get<boolean>('cantBeBlockedByOpponentsCreatures')),
					assigns_no_combat_damage_this_turn: Boolean(pt?.get<boolean>('assignsNoCombatDamageThisTurn')),
					grant_suspend_if_missing: Boolean(pt?.get<boolean>('grantSuspendIfMissing')),
					exile_resolving_spell_to_linked: Boolean(pt?.get<boolean>('exileResolvingSpellToLinked')),
					grant_trigger_spell_sunburst: Boolean(pt?.get<boolean>('grantTriggerSpellSunburst')),
					pay_any_mana_for_damage: payAny ?? null,
					pay_up_to_life_gained_mana_to_draw: Boolean(pt?.get<boolean>('payUpToLifeGainedManaToDraw')),
					gambit_combat_directive: Boolean(pt?.get<boolean>('gambitCombatDirective'))
				}
			};
		}
		case 'animate': {
			const st = pt?.get<string[]>('setTypes');
			const ss = pt?.get<string[]>('setSubtypes');
			const sc = pt?.get<string[]>('setColors');
			const sp = pt?.get('setPower');
			const stg = pt?.get('setToughness');
			return {
				animate: {
					duration: pt?.get<string>('duration') ?? null,
					add_types: cardTypeMask(pt?.get<string[]>('addTypes'), `${ctx}.addTypes`, true),
					set_types: st !== undefined ? cardTypeMask(st, `${ctx}.setTypes`, true) : null,
					remove_types: cardTypeMask(pt?.get<string[]>('removeTypes'), `${ctx}.removeTypes`, true),
					add_subtypes: (pt?.get<string[]>('addSubtypes') ?? []).map((s) => interner.subtype(s)),
					set_subtypes: ss !== undefined ? ss.map((s) => interner.subtype(s)) : null,
					set_colors: sc !== undefined ? colorMask(sc, `${ctx}.setColors`) : null,
					add_colors: colorMask(pt?.get<string[]>('addColors'), `${ctx}.addColors`),
					add_keywords: (pt?.get<string[]>('addKeywords') ?? []).map((kw) => interner.keyword(kw)),
					set_power: sp !== undefined ? translateAmount(sp, interner, `${ctx}.setPower`) : null,
					set_toughness: stg !== undefined ? translateAmount(stg, interner, `${ctx}.setToughness`) : null,
					keep_existing_types: Boolean(pt?.get<boolean>('keepExistingTypes')),
					still_a_land: Boolean(pt?.get<boolean>('stillALand')),
					remove_all_abilities: Boolean(pt?.get<boolean>('removeAllAbilities')),
					granted_ability_texts: pt?.get<string[]>('grantedAbilityTexts') ?? [],
					choose_creature_type: Boolean(pt?.get<boolean>('chooseCreatureType')),
					choose_basic_land_type: Boolean(pt?.get<boolean>('chooseBasicLandType')),
					choose_color: pt?.get<string>('chooseColorForAnimate') ?? null
				}
			};
		}
		case 'attach': {
			const select = extractSelectionMod(pt, interner, ctx);
			const ao = pt?.get('attachObject');
			return {
				attach: {
					attach_object: ao !== undefined ? translateSelector(ao, interner, `${ctx}.attachObject`) : null,
					select,
					attach_equipment_from_self_lki: Boolean(pt?.get<boolean>('attachEquipmentFromSelfLki'))
				}
			};
		}
		case 'switchPT':
			return { switchPt: { duration: pt?.get<string>('duration') ?? null } };
		case 'counterSpell': {
			const upga = pt?.get('unlessPaysGenericAmount');
			const ocpu = pt?.get('onCounteredPutUnderYourControlFilter');
			return {
				counterSpell: {
					replacement_zone: pt?.get<string>('counterReplacementZone') ?? null,
					unless_pays_generic:
						upga !== undefined ? translateAmount(upga, interner, `${ctx}.unlessPaysGenericAmount`) : null,
					on_countered_steal_filter:
						ocpu !== undefined ? translateObjectFilter(ocpu, interner, `${ctx}.onCounteredPutUnderYourControlFilter`) : null
				}
			};
		}
		case 'addMana': {
			const mrs = pt?.get('manaRestrictionSpec');
			let delayed_rider: any = null;
			if (delayedRaw !== undefined) {
				const dt = track(delayedRaw, `${ctx}.delayed`);
				delayed_rider = {
					trigger: translateTriggerDef(dt.get('trigger'), interner, `${ctx}.delayed.trigger`),
					effect: (dt.get<any[]>('effect') ?? []).map((s, i) => translateEffectStep(s, interner, `${ctx}.delayed.effect[${i}]`)),
					targets: (dt.get<any[]>('targets') ?? []).map((tg, i) =>
						translateTargetSpec(tg, interner, `${ctx}.delayed.targets[${i}]`)
					),
					next_turn: Boolean(dt.get<boolean>('nextTurn'))
				};
				dt.assertAllConsumed();
			}
			return {
				addMana: {
					production: translateManaProduction(pt!, interner, ctx),
					restriction: pt?.get<string>('manaRestriction') ?? null,
					restriction_spec:
						mrs !== undefined ? translateManaSpendingRestriction(mrs, interner, `${ctx}.manaRestrictionSpec`) : null,
					retain_until_eot: Boolean(pt?.get<boolean>('retainManaUntilEndOfTurn')),
					delayed_rider
				}
			};
		}
		case 'retainMana': {
			const uc = pt!.get<string[] | 'all'>('unemptiedColors')!;
			return {
				retainMana: { colors: uc === 'all' ? 0b0011_1111 : colorMask(uc, `${ctx}.unemptiedColors`) }
			};
		}
		case 'phaseOut': {
			const select = extractSelectionMod(pt, interner, ctx);
			return {
				phaseOut: {
					select,
					cant_phase_in_while_source_controlled: Boolean(pt?.get<boolean>('cantPhaseInWhileSourceControlled'))
				}
			};
		}
		case 'endTurn':
			return { endTurn: { active_player_may: Boolean(pt?.get<boolean>('activePlayerMay')) } };
		case 'sacrifice':
			return { sacrifice: { select: extractSelectionMod(pt, interner, ctx) } };
		case 'win': {
			const cond = pt?.get('condition');
			return { win: { condition: cond !== undefined ? translateCondition(cond, interner, `${ctx}.condition`) : null } };
		}
		case 'lose': {
			const cond = pt?.get('condition');
			return { lose: { condition: cond !== undefined ? translateCondition(cond, interner, `${ctx}.condition`) : null } };
		}
		case 'delayedTrigger': {
			let delayed: any = null;
			if (delayedRaw !== undefined) {
				const dt = track(delayedRaw, `${ctx}.delayed`);
				delayed = {
					trigger: translateTriggerDef(dt.get('trigger'), interner, `${ctx}.delayed.trigger`),
					effect: (dt.get<any[]>('effect') ?? []).map((s, i) => translateEffectStep(s, interner, `${ctx}.delayed.effect[${i}]`)),
					targets: (dt.get<any[]>('targets') ?? []).map((tg, i) =>
						translateTargetSpec(tg, interner, `${ctx}.delayed.targets[${i}]`)
					),
					next_turn: Boolean(dt.get<boolean>('nextTurn'))
				};
				dt.assertAllConsumed();
			}
			let inline_delayed: any = null;
			const rw9 = pt?.get('registerWave9DelayedTrigger');
			if (rw9 !== undefined) {
				const rt = track(rw9, `${ctx}.registerWave9DelayedTrigger`);
				inline_delayed = {
					duration: rt.get<string>('duration')!,
					sub_trigger_index: rt.get<number>('subTriggerIndex') ?? null,
					bind_subject_as_watched: Boolean(rt.get<boolean>('bindSubjectAsWatched'))
				};
				rt.assertAllConsumed();
			}
			return {
				delayedTrigger: {
					delayed,
					inline_delayed,
					return_target_and_sacrificed_at_upkeep: Boolean(pt?.get<boolean>('returnTargetAndSacrificedAtUpkeep'))
				}
			};
		}
		case 'delayedTapManaTrigger': {
			const dtms = pt!.get('delayedTapManaSpec');
			const dt = track(dtms, `${ctx}.delayedTapManaSpec`);
			const ls = dt.get<string>('landSubtype');
			const out = {
				delayedTapManaTrigger: {
					all_players: dt.get<string>('who') === 'any',
					land_subtype: ls !== undefined ? interner.subtype(ls) : null,
					mana: dt.get<string[]>('mana')!,
					to_tapping_player: dt.get<string>('recipient') === 'tappingPlayer'
				}
			};
			dt.assertAllConsumed();
			return out;
		}
		case 'delayedNextSpellCopy': {
			const dnsc = pt!.get('delayedNextSpellCopySpec');
			const dt = track(dnsc, `${ctx}.delayedNextSpellCopySpec`);
			const out = {
				delayedNextSpellCopy: {
					types: cardTypeMask(dt.get<string[]>('types'), `${ctx}.delayedNextSpellCopySpec.types`, true),
					not_types: cardTypeMask(dt.get<string[]>('notTypes'), `${ctx}.delayedNextSpellCopySpec.notTypes`, true),
					colors: colorMask(dt.get<string[]>('colors'), `${ctx}.delayedNextSpellCopySpec.colors`),
					copy_count: dt.get<number>('copyCount')!,
					may_choose_new_targets: Boolean(dt.get<boolean>('mayChooseNewTargets'))
				}
			};
			dt.assertAllConsumed();
			return out;
		}
		case 'grantPlayer': {
			const nsf = pt?.get('nextSpellFilter');
			let next_spell_types: [number, number] | null = null;
			if (nsf !== undefined) {
				const nt = track(nsf, `${ctx}.nextSpellFilter`);
				next_spell_types = [
					cardTypeMask(nt.get<string[]>('types'), `${ctx}.nextSpellFilter.types`, true),
					cardTypeMask(nt.get<string[]>('notTypes'), `${ctx}.nextSpellFilter.notTypes`, true)
				];
				nt.assertAllConsumed();
			}
			const oscm = pt?.get('opponentsSpellsCostMoreUntilNextTurn');
			let opponents_spells_cost_more_until_next_turn: [boolean, number] | null = null;
			if (oscm !== undefined) {
				const ot = track(oscm, `${ctx}.opponentsSpellsCostMoreUntilNextTurn`);
				opponents_spells_cost_more_until_next_turn = [
					Boolean(ot.get<boolean>('noncreatureOnly')),
					ot.get<number>('mana')!
				];
				ot.assertAllConsumed();
			}
			const nmpam = pt?.get('nextMainPhaseAddMana');
			let next_main_phase_add_mana: [string, any] | null = null;
			if (nmpam !== undefined) {
				const nt = track(nmpam, `${ctx}.nextMainPhaseAddMana`);
				next_main_phase_add_mana = [
					nt.get<string>('color')!,
					translateAmount(nt.get('amount'), interner, `${ctx}.nextMainPhaseAddMana.amount`)
				];
				nt.assertAllConsumed();
			}
			const nscr = pt?.get('nextSpellCostReductionGeneric');
			const ncepc = pt?.get('nextCreatureEntersWithPlusCounters');
			const fcc = pt?.get('flashCastCondition');
			const paRaw = pt?.get<string>('planarAction');
			let planar_action: string | null = null;
			if (paRaw !== undefined) {
				if (paRaw === 'planeswalk' || paRaw === 'Planeswalk') planar_action = 'planeswalk';
				else if (paRaw === 'chaos' || paRaw === 'Chaos ensues') planar_action = 'chaos';
				else throw new Error(`Unknown planarAction "${paRaw}" at ${ctx}`);
			}
			return {
				grantPlayer: {
					rules: pt?.get<string[]>('playerRules') ?? [],
					duration: pt?.get<string>('duration') ?? null,
					extra_land_plays: pt?.get<number>('extraLandPlays') ?? null,
					next_spell_types,
					spend_mana_as_any_color_top_of_library: Boolean(pt?.get<boolean>('spendManaAsAnyColorTopOfLibraryThisTurn')),
					steal_opponent_entering_creatures_until_eot: Boolean(
						pt?.get<boolean>('stealOpponentEnteringCreaturesUntilEndOfTurn')
					),
					opponents_spells_cost_more_until_next_turn,
					attack_tax_until_your_next_turn: pt?.get<number>('attackTaxUntilYourNextTurn') ?? null,
					next_spell_cost_reduction_generic:
						nscr !== undefined ? translateAmount(nscr, interner, `${ctx}.nextSpellCostReductionGeneric`) : null,
					next_creature_enters_with_plus_counters:
						ncepc !== undefined ? translateAmount(ncepc, interner, `${ctx}.nextCreatureEntersWithPlusCounters`) : null,
					next_main_phase_add_mana,
					double_tokens_this_turn: Boolean(pt?.get<boolean>('doubleTokensThisTurn')),
					flash_cast_condition: fcc !== undefined ? translateCondition(fcc, interner, `${ctx}.flashCastCondition`) : null,
					next_spell_cascade: pt?.get<number>('nextSpellCascade') ?? null,
					extra_loyalty_activations_this_turn: pt?.get<number>('extraLoyaltyActivationsThisTurn') ?? null,
					planar_action
				}
			};
		}
		case 'fight':
			return {
				fight: {
					with: translateSelector(pt!.get('with'), interner, `${ctx}.with`),
					excess_damage_to_mana: pt?.get<string>('excessDamageToMana') ?? null
				}
			};
		case 'discard':
			return { discard: { select: extractSelectionMod(pt, interner, ctx) } };
		case 'discardHand': {
			const dadh = pt?.get<any>('drawAfterDiscardHand');
			const draw_that_many = dadh === 'thatMany';
			const draw_after =
				dadh !== undefined && dadh !== 'thatMany'
					? translateAmount(dadh, interner, `${ctx}.drawAfterDiscardHand`)
					: null;
			return { discardHand: { draw_that_many, draw_after } };
		}
		case 'revealAndDiscard': {
			const cdRaw = pt?.get('coerciveDiscard');
			let spec: any = null;
			if (cdRaw !== undefined) {
				const ct = track(cdRaw, `${ctx}.coerciveDiscard`);
				const f = ct.get('filter');
				spec = {
					chooser: translatePlayerRef(ct.get('chooser'), interner, `${ctx}.coerciveDiscard.chooser`),
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.coerciveDiscard.filter`) : null,
					optional_choice: Boolean(ct.get<boolean>('optionalChoice')),
					destination: ct.get<string>('destination')!
				};
				ct.assertAllConsumed();
			}
			const prc = pt?.get<any>('partialRevealCount');
			const partial_reveal =
				prc === undefined
					? null
					: prc === 'randomOne'
						? 'randomOne'
						: { count: { amount: translateAmount(prc, interner, `${ctx}.partialRevealCount`) } };
			const cc = pt?.get('coerciveCount');
			return {
				revealAndDiscard: {
					spec,
					partial_reveal,
					coercive_count: cc !== undefined ? translateAmount(cc, interner, `${ctx}.coerciveCount`) : null,
					include_graveyard: Boolean(pt?.get<boolean>('includeGraveyardInCoercive')),
					discard_all_matching_sacrificed_colors: Boolean(pt?.get<boolean>('discardAllMatchingSacrificedColors')),
					discard_all_with_chosen_name: Boolean(pt?.get<boolean>('discardAllWithChosenName'))
				}
			};
		}
		case 'tap':
			return { tap: { select: extractSelectionMod(pt, interner, ctx) } };
		case 'untap':
			return { untap: { select: extractSelectionMod(pt, interner, ctx) } };
		case 'freezeUntap':
			return { freezeUntap: { duration: pt?.get<string>('duration') ?? null } };
		case 'turnFace': {
			const select = extractSelectionMod(pt, interner, ctx);
			return {
				turnFace: {
					face_up: pt?.get<string>('faceDirection') !== 'down',
					select
				}
			};
		}
		case 'dig':
			return {
				dig: {
					spec: translateDigSpec(pt!.get('dig'), interner, `${ctx}.dig`),
					look_only: Boolean(pt?.get<boolean>('lookOnly'))
				}
			};
		case 'exileUntil': {
			const eus = pt!.get('exileUntilSpec');
			const et = track(eus, `${ctx}.exileUntilSpec`);
			const lo = et.get('libraryOwner');
			const actor = et.get('actor');
			const cfc = et.get('castFreeCondition');
			const out = {
				exileUntil: {
					spec: {
						filter: translateObjectFilter(et.get('filter'), interner, `${ctx}.exileUntilSpec.filter`),
						library_owner: lo !== undefined ? translateSelector(lo, interner, `${ctx}.exileUntilSpec.libraryOwner`) : null,
						actor: actor !== undefined ? translatePlayerRef(actor, interner, `${ctx}.exileUntilSpec.actor`) : null,
						hit_action: et.get<string>('hitAction')!,
						cast_free_condition:
							cfc !== undefined ? translateCondition(cfc, interner, `${ctx}.exileUntilSpec.castFreeCondition`) : null,
						fallback_to_hand: Boolean(et.get<boolean>('fallbackToHand')),
						spend_mana_as_any_color: Boolean(et.get<boolean>('spendManaAsAnyColor')),
						without_paying_mana_cost: Boolean(et.get<boolean>('withoutPayingManaCost')),
						spells_only: Boolean(et.get<boolean>('spellsOnly')),
						pay_life_equal_mana_value: Boolean(et.get<boolean>('payLifeEqualManaValue')),
						rest_destination: et.get<string>('restDestination')!
					}
				}
			};
			et.assertAllConsumed();
			return out;
		}
		case 'pileSplit': {
			const ps = pt!.get('pileSplit');
			const pst = track(ps, `${ctx}.pileSplit`);
			const out = {
				pileSplit: {
					spec: {
						reveal: Boolean(pst.get<boolean>('reveal')),
						pile_maker: pst.get<string>('pileMaker')!,
						pile_chooser: pst.get<string>('pileChooser')!,
						chosen_to: pst.get<string>('chosenTo')!,
						other_to: pst.get<string>('otherTo')!,
						other_random_order: Boolean(pst.get<boolean>('otherRandomOrder'))
					}
				}
			};
			pst.assertAllConsumed();
			return out;
		}
		case 'grantPlayFromExile': {
			const select = extractSelectionMod(pt, interner, ctx);
			return {
				grantPlayFromExile: {
					spec: translatePlayFromExileSpec(pt!.get('playFromExile'), interner, `${ctx}.playFromExile`),
					select,
					cast_spell_cost_tax_for_opponents: pt?.get<number>('castSpellCostTaxForOpponents') ?? null
				}
			};
		}
		case 'grantGraveyardCast': {
			const gcs = pt?.get('graveyardCastSpec');
			let spec: any = null;
			if (gcs !== undefined) {
				const gt = track(gcs, `${ctx}.graveyardCastSpec`);
				const alt = gt.get<string>('alternativeManaCost');
				spec = {
					until_end_of_next_turn: gt.get<string>('duration') === 'untilEndOfYourNextTurn',
					flashback_equal_mana_cost: Boolean(gt.get<boolean>('flashbackEqualManaCost')),
					alternative_mana_cost: alt !== undefined ? translateManaCost(alt) : null,
					without_paying_mana_cost: Boolean(gt.get<boolean>('withoutPayingManaCost')),
					exile_if_would_enter_graveyard: Boolean(gt.get<boolean>('exileIfWouldEnterGraveyard'))
				};
				gt.assertAllConsumed();
			}
			return {
				grantGraveyardCast: {
					spec,
					grant_adventure_until_end_of_next_turn: Boolean(pt?.get<boolean>('grantGraveyardAdventureUntilEndOfNextTurn'))
				}
			};
		}
		case 'castFree': {
			const cfs = pt?.get('castFreeSpec');
			let spec: any = null;
			if (cfs !== undefined) {
				const ct = track(cfs, `${ctx}.castFreeSpec`);
				const f = ct.get('filter');
				const alt = ct.get<string>('alternativeManaCost');
				const tmm = ct.get('totalMaxMv');
				spec = {
					copy_card_first: Boolean(ct.get<boolean>('copyCardFirst')),
					without_paying_mana_cost: Boolean(ct.get<boolean>('withoutPayingManaCost')),
					filter: f !== undefined ? translateObjectFilter(f, interner, `${ctx}.castFreeSpec.filter`) : null,
					up_to_count: ct.get<number>('upToCount') ?? null,
					exile_if_put_into_graveyard: Boolean(ct.get<boolean>('exileIfPutIntoGraveyard')),
					alternative_mana_cost: alt !== undefined ? translateManaCost(alt) : null,
					pay_life_equal_mana_value: Boolean(ct.get<boolean>('payLifeEqualManaValue')),
					total_max_mv: tmm !== undefined ? translateAmount(tmm, interner, `${ctx}.castFreeSpec.totalMaxMv`) : null,
					exiled_with_self: Boolean(ct.get<boolean>('exiledWithSelf'))
				};
				ct.assertAllConsumed();
			}
			return {
				castFree: {
					spec,
					at_random: Boolean(pt?.get<boolean>('atRandom')),
					cast_any_number_from_exiled: Boolean(pt?.get<boolean>('castAnyNumberFromExiled'))
				}
			};
		}
		case 'goad':
			return { goad: { duration: pt?.get<string>('duration') ?? null } };
		case 'connive':
			return {
				connive: {
					for_each_convoking_creature_steps: (pt?.get<any[]>('forEachConvokingCreatureSteps') ?? []).map((s, i) =>
						translateEffectStep(s, interner, `${ctx}.forEachConvokingCreatureSteps[${i}]`)
					)
				}
			};
		case 'gainControl':
			return {
				gainControl: {
					duration: pt?.get<string>('duration') ?? null,
					untap: Boolean(pt?.get<boolean>('untap'))
				}
			};
		case 'reveal': {
			const select = extractSelectionMod(pt, interner, ctx);
			return {
				reveal: {
					select,
					look_only: Boolean(pt?.get<boolean>('lookOnly')),
					special_tag: pt?.get<string>('wave7Effect') ?? null
				}
			};
		}
		case 'preventDamage':
			return { preventDamage: { spec: translatePreventSpec(pt!.get('preventSpec'), interner, `${ctx}.preventSpec`) } };
		case 'exileInsteadOfDying':
			return { exileInsteadOfDying: { duration: pt?.get<string>('duration') ?? null } };
		case 'combatRestriction': {
			const cr = pt?.get('combatRestriction');
			let spec: any = null;
			if (cr !== undefined) {
				const ct = track(cr, `${ctx}.combatRestriction`);
				const eb = ct.get('exceptBy');
				let except_by: any = null;
				if (eb !== undefined) {
					const et = track(eb, `${ctx}.combatRestriction.exceptBy`);
					except_by = {
						types: cardTypeMask(et.get<string[]>('types'), `${ctx}.combatRestriction.exceptBy.types`, true),
						subtypes: (et.get<string[]>('subtypes') ?? []).map((s) => interner.subtype(s)),
						colors: colorMask(et.get<string[]>('colors'), `${ctx}.combatRestriction.exceptBy.colors`),
						not_colors: colorMask(et.get<string[]>('notColors'), `${ctx}.combatRestriction.exceptBy.notColors`),
						artifact_or_colors: colorMask(
							et.get<string[]>('artifactOrColors'),
							`${ctx}.combatRestriction.exceptBy.artifactOrColors`
						),
						keywords: (et.get<string[]>('keywords') ?? []).map((kw) => interner.keyword(kw)),
						min_blockers: et.get<number>('minBlockers') ?? null,
						max_power: et.get<number>('maxPower') ?? null
					};
					et.assertAllConsumed();
				}
				spec = { kind: ct.get<string>('kind')!, except_by };
				ct.assertAllConsumed();
			}
			const mapr = pt?.get('mustAttackPlayerRef');
			const uyntcd = pt?.get('untilYourNextTurnCombatDirective');
			let until_your_next_turn_directive: [boolean, boolean] | null = null;
			if (uyntcd !== undefined) {
				const ut = track(uyntcd, `${ctx}.untilYourNextTurnCombatDirective`);
				until_your_next_turn_directive = [Boolean(ut.get<boolean>('mustAttack')), Boolean(ut.get<boolean>('avoidYou'))];
				ut.assertAllConsumed();
			}
			return {
				combatRestriction: {
					spec,
					duration: pt?.get<string>('duration') ?? null,
					choose_odd_or_even_cant_block: Boolean(pt?.get<boolean>('chooseOddOrEvenCantBlockThisTurn')),
					must_attack_next_combat: Boolean(pt?.get<boolean>('mustAttackNextCombat')),
					must_attack_player:
						mapr !== undefined ? translatePlayerRef(mapr, interner, `${ctx}.mustAttackPlayerRef`) : null,
					until_your_next_turn_directive
				}
			};
		}
		case 'becomeCopy': {
			const cm = pt?.get('copyMod');
			return {
				becomeCopy: {
					copy_source: translateSelector(pt!.get('copySource'), interner, `${ctx}.copySource`),
					duration: pt?.get<string>('duration') ?? null,
					copy_mod: cm !== undefined ? translateCopyMod(cm, interner, `${ctx}.copyMod`) : null
				}
			};
		}
		case 'redirectTargets': {
			const rs = pt!.get('redirectSpec');
			const rt = track(rs, `${ctx}.redirectSpec`);
			const out = {
				redirectTargets: {
					spec: {
						mode: rt.get<string>('mode')!,
						force_target_self: Boolean(rt.get<boolean>('forceTargetSelf'))
					}
				}
			};
			rt.assertAllConsumed();
			return out;
		}
		case 'castNameLock':
			return {
				castNameLock: {
					name_ref: translateRef(pt!.get('castNameLockRef'), `${ctx}.castNameLockRef`),
					duration: pt?.get<string>('duration') ?? null
				}
			};
		case 'cumulativeUpkeep':
			return {
				cumulativeUpkeep: {
					cost: (pt?.get<any[]>('cumulativeUpkeepCost') ?? []).map((c, i) =>
						translateCostDef(c, interner, `${ctx}.cumulativeUpkeepCost[${i}]`)
					),
					text: pt?.get<string>('cumulativeUpkeepText') ?? null
				}
			};
		case 'amass': {
			const sub = pt?.get<string>('amassSubtype');
			return { amass: { subtype: sub !== undefined ? interner.subtype(sub) : null } };
		}
		case 'incubate': {
			const cnt = pt?.get('count');
			return { incubate: { count: cnt !== undefined ? translateAmount(cnt, interner, `${ctx}.count`) : null } };
		}
		case 'suspect':
			return { suspect: { unsuspect: Boolean(pt?.get<boolean>('unsuspect')) } };
		case 'flipCoin':
			return {
				flipCoin: {
					until_lose: Boolean(pt?.get<boolean>('coinFlipUntilLose')),
					win_effect: (pt?.get<any[]>('winFlipEffect') ?? []).map((s, i) =>
						translateEffectStep(s, interner, `${ctx}.winFlipEffect[${i}]`)
					),
					lose_effect: (pt?.get<any[]>('loseFlipEffect') ?? []).map((s, i) =>
						translateEffectStep(s, interner, `${ctx}.loseFlipEffect[${i}]`)
					)
				}
			};
		case 'rollDie': {
			const bonus = pt?.get('dieBonus');
			const table = (pt?.get<any[]>('dieRollTable') ?? []).map((b, i) => {
				const bt = track(b, `${ctx}.dieRollTable[${i}]`);
				const item = {
					min: bt.get<number>('min')!,
					max: bt.get<number>('max')!,
					effect: (bt.get<any[]>('effect') ?? []).map((s, si) =>
						translateEffectStep(s, interner, `${ctx}.dieRollTable[${i}].effect[${si}]`)
					)
				};
				bt.assertAllConsumed();
				return item;
			});
			return {
				rollDie: {
					sides: pt!.get<number>('dieSides')!,
					bonus: bonus !== undefined ? translateAmount(bonus, interner, `${ctx}.dieBonus`) : null,
					table
				}
			};
		}
		case 'createEmblem':
			return { createEmblem: { abilities: pt?.get<string[]>('emblemAbilities') ?? [] } };
		case 'createRoleToken':
			return { createRoleToken: { role: pt!.get<string>('roleKind')! } };
		case 'doubleOrTriple': {
			const ds = pt!.get('doubleSpec');
			const dt = track(ds, `${ctx}.doubleSpec`);
			const ctr = dt.get<string>('counter');
			const rfc = pt?.get('repeatFactorCount');
			const out = {
				doubleOrTriple: {
					spec: {
						factor: dt.get<number>('factor')!,
						target: dt.get<string>('target')!,
						counter: ctr !== undefined ? translateCounterTarget(ctr, interner) : null,
						duration: dt.get<string>('duration') ?? null,
						repeat_factor_count:
							rfc !== undefined ? translateAmount(rfc, interner, `${ctx}.repeatFactorCount`) : null
					}
				}
			};
			dt.assertAllConsumed();
			return out;
		}
		case 'exchange': {
			const es = pt!.get('exchangeSpec');
			const et = track(es, `${ctx}.exchangeSpec`);
			const sec = et.get('second');
			const out = {
				exchange: {
					spec: {
						kind: et.get<string>('kind')!,
						second: sec !== undefined ? translateSelector(sec, interner, `${ctx}.exchangeSpec.second`) : null,
						duration: et.get<string>('duration') ?? null
					}
				}
			};
			et.assertAllConsumed();
			return out;
		}
		case 'chooseDesignation':
			return { chooseDesignation: { kind: pt!.get<string>('chooseKind')! } };
		case 'ventureIntoDungeon':
			return { ventureIntoDungeon: { undercity: pt?.get<string>('dungeonKind') === 'undercity' } };
		case 'villainousChoice': {
			const opts = pt!.get<[any[], any[]]>('villainousOptions')!;
			const labels = pt!.get<[string, string]>('villainousOptionLabels')!;
			return {
				villainousChoice: {
					options: [
						opts[0].map((s, i) => translateEffectStep(s, interner, `${ctx}.villainousOptions[0][${i}]`)),
						opts[1].map((s, i) => translateEffectStep(s, interner, `${ctx}.villainousOptions[1][${i}]`))
					],
					labels
				}
			};
		}
		case 'vote': {
			const vs = pt!.get('voteSpec');
			const vt = track(vs, `${ctx}.voteSpec`);
			const out = {
				vote: {
					spec: {
						options: vt.get<string[]>('options')!,
						extra_votes_for_actor: vt.get<number>('extraVotesForActor') ?? 0,
						per_option_effect: (vt.get<any[][]>('perOptionEffect') ?? []).map((arr, ai) =>
							arr.map((s, si) => translateEffectStep(s, interner, `${ctx}.voteSpec.perOptionEffect[${ai}][${si}]`))
						),
						per_winning_effect: (vt.get<any[][]>('perWinningEffect') ?? []).map((arr, ai) =>
							arr.map((s, si) => translateEffectStep(s, interner, `${ctx}.voteSpec.perWinningEffect[${ai}][${si}]`))
						),
						tie_winner_index: vt.get<number>('tieWinnerIndex') ?? null
					}
				}
			};
			vt.assertAllConsumed();
			return out;
		}
		case 'meld':
			return {
				meld: {
					partner_name: pt!.get<string>('meldPartnerName')!,
					result_name: pt!.get<string>('meldResultName')!,
					tapped_and_attacking: Boolean(pt?.get<boolean>('meldTappedAndAttacking')),
					partner_must_attack: Boolean(pt?.get<boolean>('meldPartnerMustAttack'))
				}
			};
		case 'forEachPlayerLoop': {
			const cotb = pt?.get('chooseObjectToBind');
			let choose_object_to_bind: [any, boolean] | null = null;
			if (cotb !== undefined) {
				const ct = track(cotb, `${ctx}.chooseObjectToBind`);
				choose_object_to_bind = [
					translateObjectFilter(ct.get('filter'), interner, `${ctx}.chooseObjectToBind.filter`),
					Boolean(ct.get<boolean>('optional'))
				];
				ct.assertAllConsumed();
			}
			return {
				forEachPlayerLoop: {
					players: pt!.get<string>('loopPlayers')!,
					steps: (pt?.get<any[]>('loopSteps') ?? []).map((s, i) =>
						translateEffectStep(s, interner, `${ctx}.loopSteps[${i}]`)
					),
					choose_random_opponent: Boolean(pt?.get<boolean>('chooseRandomOpponent')),
					exclude_attacked_last_combat: Boolean(pt?.get<boolean>('excludeAttackedLastCombat')),
					exclude_event_player: Boolean(pt?.get<boolean>('excludeEventPlayer')),
					choose_object_to_bind
				}
			};
		}
		case 'punisherChoice': {
			const p = pt!.get('punisher');
			const pnt = track(p, `${ctx}.punisher`);
			const rc = pnt.get('repeatCount');
			const out = {
				punisherChoice: {
					spec: {
						players: pnt.get<string>('players') ?? null,
						default_steps: (pnt.get<any[]>('defaultSteps') ?? []).map((s, i) =>
							translateEffectStep(s, interner, `${ctx}.punisher.defaultSteps[${i}]`)
						),
						unless_cost: (pnt.get<any[]>('unlessCost') ?? []).map((c, i) =>
							translateCostDef(c, interner, `${ctx}.punisher.unlessCost[${i}]`)
						),
						unless_effect: (pnt.get<any[]>('unlessEffect') ?? []).map((s, i) =>
							translateEffectStep(s, interner, `${ctx}.punisher.unlessEffect[${i}]`)
						),
						unless_who: translatePlayerRef(pnt.get('unlessWho'), interner, `${ctx}.punisher.unlessWho`),
						repeat_count: rc !== undefined ? translateAmount(rc, interner, `${ctx}.punisher.repeatCount`) : null,
						may_first: Boolean(pnt.get<boolean>('mayFirst')),
						mandatory_if_able: Boolean(pnt.get<boolean>('mandatoryIfAble')),
						track_not_done_kind: pnt.get<string>('trackNotDoneKind') ?? null,
						track_done_kind: pnt.get<string>('trackDoneKind') ?? null
					}
				}
			};
			pnt.assertAllConsumed();
			return out;
		}
		case 'partitionKeepByTypes': {
			const kcpp = pt?.get('keepCountPerPlayer');
			return {
				partitionKeepByTypes: {
					types: cardTypeMask(pt?.get<string[]>('partitionTypes'), `${ctx}.partitionTypes`, true),
					keep_count_per_player:
						kcpp !== undefined ? translateAmount(kcpp, interner, `${ctx}.keepCountPerPlayer`) : null,
					chooser_you: pt?.get<string>('partitionChooser') === 'you',
					all_types: Boolean(pt?.get<boolean>('partitionAllTypes')),
					nonland_only: Boolean(pt?.get<boolean>('partitionNonlandOnly')),
					put_vow_counter: Boolean(pt?.get<boolean>('partitionPutVowCounter'))
				}
			};
		}
		case 'repeatSequence': {
			const rs = pt!.get('repeatSequence');
			const rt = track(rs, `${ctx}.repeatSequence`);
			const out = {
				repeatSequence: {
					steps: (rt.get<any[]>('steps') ?? []).map((s, i) =>
						translateEffectStep(s, interner, `${ctx}.repeatSequence.steps[${i}]`)
					),
					condition: translateCondition(rt.get('condition'), interner, `${ctx}.repeatSequence.condition`),
					max_iterations: rt.get<number>('maxIterations') ?? null
				}
			};
			rt.assertAllConsumed();
			return out;
		}
		case 'conditionalSequence': {
			const cs = pt!.get('conditionalSequence');
			const ct = track(cs, `${ctx}.conditionalSequence`);
			const out = {
				conditionalSequence: {
					condition: translateCondition(ct.get('condition'), interner, `${ctx}.conditionalSequence.condition`),
					then_steps: (ct.get<any[]>('thenSteps') ?? []).map((s, i) =>
						translateEffectStep(s, interner, `${ctx}.conditionalSequence.thenSteps[${i}]`)
					),
					else_steps: (ct.get<any[]>('elseSteps') ?? []).map((s, i) =>
						translateEffectStep(s, interner, `${ctx}.conditionalSequence.elseSteps[${i}]`)
					)
				}
			};
			ct.assertAllConsumed();
			return out;
		}
		default:
			throw new Error(`Unknown EffectStep verb "${verb}" at ${ctx}`);
	}
}

function translateEffectStep(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const verb = t.get<string>('verb')!;
	const paramsRaw = t.get('params');
	const pt = paramsRaw !== undefined ? track(paramsRaw, `${ctx}.params`) : null;
	const delayedRaw = t.get('delayed');

	const rtRaw = pt?.get('reflexiveTrigger');
	const reflexive_trigger =
		rtRaw !== undefined ? translateReflexiveTrigger(rtRaw, interner, `${ctx}.params.reflexiveTrigger`) : null;

	const op = translateEffectOp(verb, pt, delayedRaw, interner, ctx);
	if (pt) pt.assertAllConsumed();

	const subject = translateSelector(t.get('subject'), interner, `${ctx}.subject`);
	const actorRaw = t.get('actor');
	const actor = actorRaw !== undefined ? translatePlayerRef(actorRaw, interner, `${ctx}.actor`) : null;
	const amtRaw = t.get('amount');
	const amount = amtRaw !== undefined ? translateAmount(amtRaw, interner, `${ctx}.amount`) : null;
	const optRaw = t.get('optional');
	const optional = optRaw !== undefined ? translateOptionalSpec(optRaw, interner, `${ctx}.optional`) : null;
	const gate = translateStepGate(
		t.get<number>('ifPrecedingAccepted'),
		t.get<number>('ifPrecedingDeclined'),
		t.get('condition'),
		interner,
		ctx
	);
	const bind_as = t.get<string>('bindAs') ?? null;
	const do_this_once_per_turn = Boolean(t.get<boolean>('doThisOncePerTurn'));
	const span = normalizeSpan(t.get('span'), ctx);

	t.assertAllConsumed();
	return {
		op,
		subject,
		actor,
		amount,
		optional,
		gate,
		bind_as,
		do_this_once_per_turn,
		reflexive_trigger,
		span
	};
}

// ---- KeywordDef, ModalDef, AbilityDef, Characteristics, FaceDef, CardDef, DeckDef ------------

function translatePrototypeSpec(raw: any, ctx: string): any {
	const t = track(raw, ctx);
	const out = {
		mana_cost: translateManaCost(t.get<string>('manaCost')),
		power: t.get<number>('power')!,
		toughness: t.get<number>('toughness')!,
		colors: colorMask(t.get<string[]>('colors'), `${ctx}.colors`)
	};
	t.assertAllConsumed();
	return out;
}

function translateConditionalCostReduction(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	t.get('hasDelta'); // optional compiler helper marker
	const condRaw = t.get('condition');
	const out = {
		delta: translateCostDelta(t.get('delta'), interner, `${ctx}.delta`),
		condition: condRaw !== undefined ? translateCondition(condRaw, interner, `${ctx}.condition`) : null
	};
	t.assertAllConsumed();
	return out;
}

function translateKeywordDef(raw: any, interner: Interner, ctx: string): any {
	if (typeof raw === 'string') {
		return {
			keyword: interner.keyword(raw),
			cost: null,
			param: null,
			n: null,
			cost_defs: [],
			kicker_costs: [],
			equip_filter: null,
			enchant_filter: null,
			enchant_player: null,
			affinity_filter: null,
			cycling_filter: null,
			cycling_desc: null,
			prototype_spec: null,
			awaken_n: null,
			emerge_filter: null,
			champion_filter: null,
			devour_filter: null,
			devour_x: false,
			equip_allow_planeswalker: false,
			backup_ability_start_index: null,
			gift_kind: null,
			craft_materials: [],
			craft_any_number: false,
			craft_share_card_type: false,
			splice_filter: null,
			impending_n: null,
			landwalk_filter: null,
			suspend_x: false,
			equip_cost_reduction: null,
			dynamic_amount: null
		};
	}

	const t = track(raw, ctx);
	const costStr = t.get<string>('cost');
	const ef = t.get('equipFilter');
	const enf = t.get('enchantFilter');
	const ep = t.get('enchantPlayer');
	const af = t.get('affinityFilter');
	const cf = t.get('cyclingFilter');
	const ps = t.get('prototypeSpec');
	const emf = t.get('emergeFilter');
	const chf = t.get('championFilter');
	const df = t.get('devourFilter');
	const sf = t.get('spliceFilter');
	const lf = t.get('landwalkFilter');
	const ecr = t.get('equipCostReduction');
	const da = t.get('dynamicAmount');

	const kicker_costs = ((t.get<any[]>('kickerCosts') ?? []) as any[]).map((kc, i) => {
		const kt = track(kc, `${ctx}.kickerCosts[${i}]`);
		const item = {
			cost: translateManaCost(kt.get<string>('cost')),
			cost_defs: ((kt.get<any[]>('costDefs') ?? []) as any[]).map((c, ci) =>
				translateCostDef(c, interner, `${ctx}.kickerCosts[${i}].costDefs[${ci}]`)
			),
			tags: kt.get<string[]>('tags') ?? []
		};
		kt.assertAllConsumed();
		return item;
	});

	const out = {
		keyword: interner.keyword(t.get<string>('name')!),
		cost: costStr !== undefined ? translateManaCost(costStr) : null,
		param: t.get<string>('param') ?? null,
		n: t.get<number>('n') ?? null,
		cost_defs: ((t.get<any[]>('costDefs') ?? []) as any[]).map((c, i) =>
			translateCostDef(c, interner, `${ctx}.costDefs[${i}]`)
		),
		kicker_costs,
		equip_filter: ef !== undefined ? translateObjectFilter(ef, interner, `${ctx}.equipFilter`) : null,
		enchant_filter: enf !== undefined ? translateObjectFilter(enf, interner, `${ctx}.enchantFilter`) : null,
		enchant_player: ep !== undefined ? translatePlayerFilter(ep, `${ctx}.enchantPlayer`) : null,
		affinity_filter: af !== undefined ? translateObjectFilter(af, interner, `${ctx}.affinityFilter`) : null,
		cycling_filter: cf !== undefined ? translateObjectFilter(cf, interner, `${ctx}.cyclingFilter`) : null,
		cycling_desc: t.get<string>('cyclingDesc') ?? null,
		prototype_spec: ps !== undefined ? translatePrototypeSpec(ps, `${ctx}.prototypeSpec`) : null,
		awaken_n: t.get<number>('awakenN') ?? null,
		emerge_filter: emf !== undefined ? translateObjectFilter(emf, interner, `${ctx}.emergeFilter`) : null,
		champion_filter: chf !== undefined ? translateObjectFilter(chf, interner, `${ctx}.championFilter`) : null,
		devour_filter: df !== undefined ? translateObjectFilter(df, interner, `${ctx}.devourFilter`) : null,
		devour_x: Boolean(t.get<boolean>('devourX')),
		equip_allow_planeswalker: Boolean(t.get<boolean>('equipAllowPlaneswalker')),
		backup_ability_start_index: t.get<number>('backupAbilityStartIndex') ?? null,
		gift_kind: t.get<string>('giftKind') ?? null,
		craft_materials: ((t.get<any[]>('craftMaterials') ?? []) as any[]).map((m, i) =>
			translateObjectFilter(m, interner, `${ctx}.craftMaterials[${i}]`)
		),
		craft_any_number: Boolean(t.get<boolean>('craftAnyNumber')),
		craft_share_card_type: Boolean(t.get<boolean>('craftShareCardType')),
		splice_filter: sf !== undefined ? translateObjectFilter(sf, interner, `${ctx}.spliceFilter`) : null,
		impending_n: t.get<number>('impendingN') ?? null,
		landwalk_filter: lf !== undefined ? translateObjectFilter(lf, interner, `${ctx}.landwalkFilter`) : null,
		suspend_x: Boolean(t.get<boolean>('suspendX')),
		equip_cost_reduction:
			ecr !== undefined ? translateConditionalCostReduction(ecr, interner, `${ctx}.equipCostReduction`) : null,
		dynamic_amount: da !== undefined ? translateAmount(da, interner, `${ctx}.dynamicAmount`) : null
	};
	t.assertAllConsumed();
	return out;
}

function translateModalDef(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const cca = t.get('conditionalChooseAll');
	const dm = t.get('dynamicMax');
	const ccr = t.get('conditionalChooseRange');
	const cnr = t.get('conditionalNotRandom');

	let conditional_choose_range: any = null;
	if (ccr !== undefined) {
		const ct = track(ccr, `${ctx}.conditionalChooseRange`);
		conditional_choose_range = {
			condition: translateCondition(ct.get('condition'), interner, `${ctx}.conditionalChooseRange.condition`),
			min: ct.get<number>('min')!,
			max: ct.get<number>('max')!
		};
		ct.assertAllConsumed();
	}

	const modes = ((t.get<any[]>('modes') ?? []) as any[]).map((m, i) => {
		const mt = track(m, `${ctx}.modes[${i}]`);
		const item = {
			targets: ((mt.get<any[]>('targets') ?? []) as any[]).map((tg, ti) =>
				translateTargetSpec(tg, interner, `${ctx}.modes[${i}].targets[${ti}]`)
			),
			effect: ((mt.get<any[]>('effect') ?? []) as any[]).map((s, si) =>
				translateEffectStep(s, interner, `${ctx}.modes[${i}].effect[${si}]`)
			),
			span: normalizeSpan(mt.get('span'), `${ctx}.modes[${i}]`)
		};
		mt.assertAllConsumed();
		return item;
	});

	const out = {
		min: t.get<number>('min')!,
		max: t.get<number>('max')!,
		allow_repeat: Boolean(t.get<boolean>('allowRepeat')),
		once_per_turn_unique: Boolean(t.get<boolean>('oncePerTurnUnique')),
		up_to: Boolean(t.get<boolean>('upTo')),
		conditional_choose_all:
			cca !== undefined ? translateCondition(cca, interner, `${ctx}.conditionalChooseAll`) : null,
		modes,
		per_mode_costs: ((t.get<any[][]>('perModeCosts') ?? []) as any[][]).map((cs, i) =>
			cs.map((c, ci) => translateCostDef(c, interner, `${ctx}.perModeCosts[${i}][${ci}]`))
		),
		unchosen_permanent: Boolean(t.get<boolean>('unchosenPermanent')),
		opponent_chooses: t.get<string>('opponentChooses') ?? null,
		pawprint_budget: t.get<number>('pawprintBudget') ?? null,
		pawprint_costs: t.get<number[]>('pawprintCosts') ?? [],
		dynamic_max: dm !== undefined ? translateAmount(dm, interner, `${ctx}.dynamicMax`) : null,
		random_mode: Boolean(t.get<boolean>('randomMode')),
		prefix_effect: ((t.get<any[]>('prefixEffect') ?? []) as any[]).map((s, i) =>
			translateEffectStep(s, interner, `${ctx}.prefixEffect[${i}]`)
		),
		suffix_effect: ((t.get<any[]>('suffixEffect') ?? []) as any[]).map((s, i) =>
			translateEffectStep(s, interner, `${ctx}.suffixEffect[${i}]`)
		),
		conditional_choose_range,
		conditional_not_random:
			cnr !== undefined ? translateCondition(cnr, interner, `${ctx}.conditionalNotRandom`) : null,
		different_player_targets_per_mode: Boolean(t.get<boolean>('differentPlayerTargetsPerMode'))
	};
	t.assertAllConsumed();
	return out;
}

function translateSpellAbilityBody(t: KeyTracker, interner: Interner, ctx: string): any {
	const id = t.get<string>('id') ?? null;
	const modalRaw = t.get('modal');
	const ccRaw = t.get('castCondition');
	return {
		id,
		additional_costs: ((t.get<any[]>('additionalCosts') ?? []) as any[]).map((c, i) =>
			translateCostDef(c, interner, `${ctx}.additionalCosts[${i}]`)
		),
		targets: ((t.get<any[]>('targets') ?? []) as any[]).map((tg, i) =>
			translateTargetSpec(tg, interner, `${ctx}.targets[${i}]`)
		),
		effect: ((t.get<any[]>('effect') ?? []) as any[]).map((s, i) =>
			translateEffectStep(s, interner, `${ctx}.effect[${i}]`)
		),
		modal: modalRaw !== undefined ? translateModalDef(modalRaw, interner, `${ctx}.modal`) : null,
		cast_restrictions: t.get<string[]>('castRestrictions') ?? [],
		cast_condition: ccRaw !== undefined ? translateCondition(ccRaw, interner, `${ctx}.castCondition`) : null,
		x_cant_be_zero: Boolean(t.get<boolean>('xCantBeZero')),
		span: normalizeSpan(t.get('span'), ctx)
	};
}

function translateAbilityDef(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const kind = t.get<string>('kind')!;
	let res: any;
	switch (kind) {
		case 'keyword':
			res = {
				keyword: {
					keyword: translateKeywordDef(t.get('keyword'), interner, `${ctx}.keyword`),
					id: t.get<string>('id') ?? null,
					span: normalizeSpan(t.get('span'), ctx)
				}
			};
			break;
		case 'spell':
			res = { spell: translateSpellAbilityBody(t, interner, ctx) };
			break;
		case 'activated': {
			const modalRaw = t.get('modal');
			const acRaw = t.get('activationCondition');
			const acrRaw = t.get('activationCostReduction');
			const azRaw = t.get('activationZones');
			const ckRaw = t.get<string>('costKeyword');
			const gcRaw = t.get('grantCondition');
			res = {
				activated: {
					id: t.get<string>('id')!,
					cost: ((t.get<any[]>('cost') ?? []) as any[]).map((c, i) =>
						translateCostDef(c, interner, `${ctx}.cost[${i}]`)
					),
					targets: ((t.get<any[]>('targets') ?? []) as any[]).map((tg, i) =>
						translateTargetSpec(tg, interner, `${ctx}.targets[${i}]`)
					),
					effect: ((t.get<any[]>('effect') ?? []) as any[]).map((s, i) =>
						translateEffectStep(s, interner, `${ctx}.effect[${i}]`)
					),
					modal: modalRaw !== undefined ? translateModalDef(modalRaw, interner, `${ctx}.modal`) : null,
					timing: t.get<string>('timing')!,
					is_mana: Boolean(t.get<boolean>('isMana')),
					activation_restrictions: t.get<string[]>('activationRestrictions') ?? [],
					activation_condition:
						acRaw !== undefined ? translateCondition(acRaw, interner, `${ctx}.activationCondition`) : null,
					activator_who: t.get<string>('activatorWho') ?? null,
					power_up_reduction: Boolean(t.get<boolean>('powerUpReduction')),
					x_cant_be_zero: Boolean(t.get<boolean>('xCantBeZero')),
					activation_cost_reduction:
						acrRaw !== undefined
							? translateConditionalCostReduction(acrRaw, interner, `${ctx}.activationCostReduction`)
							: null,
					activation_zones:
						azRaw !== undefined ? zoneMask(azRaw, `${ctx}.activationZones`) : ZONE_BITS.battlefield,
					cost_keyword: ckRaw !== undefined ? interner.keyword(ckRaw) : null,
					intrinsic: Boolean(t.get<boolean>('intrinsic')),
					text: t.get<string>('text') ?? null,
					grant_condition:
						gcRaw !== undefined ? translateCondition(gcRaw, interner, `${ctx}.grantCondition`) : null,
					x_spend_colors: colorMask(t.get<string[]>('xSpendColors'), `${ctx}.xSpendColors`),
					x_colored_only: Boolean(t.get<boolean>('xColoredOnly')),
					x_max_one_per_color: Boolean(t.get<boolean>('xMaxOnePerColor')),
					span: normalizeSpan(t.get('span'), ctx)
				}
			};
			break;
		}
		case 'triggered': {
			const condRaw = t.get('condition');
			const gcRaw = t.get('grantCondition');
			const modalRaw = t.get('modal');
			res = {
				triggered: {
					trigger: translateTriggerDef(t.get('trigger'), interner, `${ctx}.trigger`),
					condition: condRaw !== undefined ? translateCondition(condRaw, interner, `${ctx}.condition`) : null,
					grant_condition:
						gcRaw !== undefined ? translateCondition(gcRaw, interner, `${ctx}.grantCondition`) : null,
					targets: ((t.get<any[]>('targets') ?? []) as any[]).map((tg, i) =>
						translateTargetSpec(tg, interner, `${ctx}.targets[${i}]`)
					),
					effect: ((t.get<any[]>('effect') ?? []) as any[]).map((s, i) =>
						translateEffectStep(s, interner, `${ctx}.effect[${i}]`)
					),
					modal: modalRaw !== undefined ? translateModalDef(modalRaw, interner, `${ctx}.modal`) : null,
					text: t.get<string>('text') ?? null,
					span: normalizeSpan(t.get('span'), ctx)
				}
			};
			break;
		}
		case 'static':
			res = {
				static: {
					static_def: translateStaticDef(t.get('static'), interner, `${ctx}.static`),
					span: normalizeSpan(t.get('span'), ctx)
				}
			};
			break;
		case 'replacement':
			res = {
				replacement: {
					replacement: translateReplacementDef(t.get('replacement'), interner, `${ctx}.replacement`),
					span: normalizeSpan(t.get('span'), ctx)
				}
			};
			break;
		case 'unsupported': {
			const ckRaw = t.get<string>('costKeyword');
			const acRaw = t.get('activationCondition');
			const acrRaw = t.get('activationCostReduction');
			const ccRaw = t.get('castCondition');
			const trRaw = t.get('trigger');
			const condRaw = t.get('condition');
			const gcRaw = t.get('grantCondition');
			res = {
				unsupported: {
					reason: t.get<string>('reason')!,
					text: t.get<string>('text')!,
					span: normalizeSpan(t.get('span'), ctx),
					unparsed: ((t.get<any[]>('unparsed') ?? []) as any[]).map((sp, i) =>
						normalizeSpan(sp, `${ctx}.unparsed[${i}]`)
					),
					id: t.get<string>('id') ?? null,
					cost: ((t.get<any[]>('cost') ?? []) as any[]).map((c, i) =>
						translateCostDef(c, interner, `${ctx}.cost[${i}]`)
					),
					cost_complete: t.get<boolean>('costComplete') ?? null,
					cost_keyword: ckRaw !== undefined ? interner.keyword(ckRaw) : null,
					timing: t.get<string>('timing') ?? null,
					is_mana: Boolean(t.get<boolean>('isMana')),
					effect: ((t.get<any[]>('effect') ?? []) as any[]).map((s, i) =>
						translateEffectStep(s, interner, `${ctx}.effect[${i}]`)
					),
					targets: ((t.get<any[]>('targets') ?? []) as any[]).map((tg, i) =>
						translateTargetSpec(tg, interner, `${ctx}.targets[${i}]`)
					),
					activation_restrictions: t.get<string[]>('activationRestrictions') ?? [],
					activation_condition:
						acRaw !== undefined ? translateCondition(acRaw, interner, `${ctx}.activationCondition`) : null,
					activator_who: t.get<string>('activatorWho') ?? null,
					power_up_reduction: Boolean(t.get<boolean>('powerUpReduction')),
					x_cant_be_zero: Boolean(t.get<boolean>('xCantBeZero')),
					activation_cost_reduction:
						acrRaw !== undefined
							? translateConditionalCostReduction(acrRaw, interner, `${ctx}.activationCostReduction`)
							: null,
					cast_restrictions: t.get<string[]>('castRestrictions') ?? [],
					cast_condition: ccRaw !== undefined ? translateCondition(ccRaw, interner, `${ctx}.castCondition`) : null,
					trigger: trRaw !== undefined ? translateTriggerDef(trRaw, interner, `${ctx}.trigger`) : null,
					condition: condRaw !== undefined ? translateCondition(condRaw, interner, `${ctx}.condition`) : null,
					grant_condition:
						gcRaw !== undefined ? translateCondition(gcRaw, interner, `${ctx}.grantCondition`) : null
				}
			};
			break;
		}
		default:
			throw new Error(`Unknown AbilityDef kind="${kind}" at ${ctx}`);
	}
	t.assertAllConsumed();
	return res;
}

function translateCharacteristics(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const mana_cost = translateManaCost(t.get<string>('manaCost'));
	const types = cardTypeMask(t.get<string[]>('types'), `${ctx}.types`, true);
	const subtypes = ((t.get<string[]>('subtypes') ?? []) as string[]).map((s) => interner.subtype(s));
	const supertypes = supertypeMask(t.get<string[]>('supertypes'), `${ctx}.supertypes`, true);
	const colors = colorMask(t.get<string[]>('colors'), `${ctx}.colors`);
	const ci = t.get<string[]>('colorIndicator');
	const color_indicator = ci !== undefined ? colorMask(ci, `${ctx}.colorIndicator`) : null;
	const power = t.get<number>('power');
	const toughness = t.get<number>('toughness');
	const ptDef = Boolean(t.get<boolean>('ptDefinedByAbility'));
	let pt: any = null;
	if (ptDef) {
		pt = { cda: { power: power ?? null, toughness: toughness ?? null } };
	} else if (power !== undefined && toughness !== undefined) {
		pt = { fixed: { power, toughness } };
	} else if (power !== undefined || toughness !== undefined) {
		pt = { cda: { power: power ?? null, toughness: toughness ?? null } };
	}
	const loyalty = t.get<number>('loyalty') ?? null;
	const defense = t.get<number>('defense') ?? null;
	t.assertAllConsumed();
	return { mana_cost, types, subtypes, supertypes, colors, color_indicator, pt, loyalty, defense };
}

function translateFaceDef(raw: any, interner: Interner, ctx: string): any {
	const t = track(raw, ctx);
	const name = t.get<string>('name')!;
	const characteristics = translateCharacteristics(t.get('characteristics'), interner, `${ctx}.characteristics`);
	const abilities = ((t.get<any[]>('abilities') ?? []) as any[]).map((ab, i) =>
		translateAbilityDef(ab, interner, `${ctx}.abilities[${i}]`)
	);
	const has_read_ahead = Boolean(t.get<boolean>('hasReadAhead'));
	const ps = t.get('prototypeSpec');
	const prototype_spec = ps !== undefined ? translatePrototypeSpec(ps, `${ctx}.prototypeSpec`) : null;
	const css = t.get('cleavedSpellSpec');
	let cleaved_spell_spec: any = null;
	if (css !== undefined) {
		const ct = track(css, `${ctx}.cleavedSpellSpec`);
		ct.get('kind');
		cleaved_spell_spec = translateSpellAbilityBody(ct, interner, `${ctx}.cleavedSpellSpec`);
		ct.assertAllConsumed();
	}
	const gps = t.get('giftPromisedSpellSpec');
	let gift_promised_spell_spec: any = null;
	if (gps !== undefined) {
		const gt = track(gps, `${ctx}.giftPromisedSpellSpec`);
		gt.get('kind');
		gift_promised_spell_spec = translateSpellAbilityBody(gt, interner, `${ctx}.giftPromisedSpellSpec`);
		gt.assertAllConsumed();
	}
	t.assertAllConsumed();
	return {
		name,
		characteristics,
		abilities,
		has_read_ahead,
		prototype_spec,
		cleaved_spell_spec,
		gift_promised_spell_spec
	};
}

function translateCardDef(raw: any, interner: Interner): any {
	const t = track(raw, `CardDef(${raw.name ?? raw.oracleId})`);
	const oracle_id = t.get<string>('oracleId')!;
	const compiler_version = t.get<number>('compilerVersion')!;
	const text_hash = t.get<string>('textHash')!;
	const name = t.get<string>('name')!;
	const layout = t.get<string>('layout') ?? 'normal';
	const faces = ((t.get<any[]>('faces') ?? []) as any[]).map((f, i) =>
		translateFaceDef(f, interner, `CardDef(${name}).faces[${i}]`)
	);
	const fully_supported = Boolean(t.get<boolean>('fullySupported'));
	t.assertAllConsumed();
	return {
		oracle_id,
		compiler_version,
		text_hash,
		name,
		layout,
		faces,
		fully_supported
	};
}

// ---- Main Runner ----------------------------------------------------------------------------

async function main(): Promise<void> {
	const args = parseCliArgs(process.argv.slice(2));
	const startMs = Date.now();

	const compiledDefs: any[] = [];
	const bulkOracleByName = new Map<string, string>();
	const seenOracleIds = new Map<string, any>();

	if (args.precons) {
		const cards = preconCards();
		for (const c of cards) {
			const def = compileCard(c);
			seenOracleIds.set(def.oracleId, def);
			bulkOracleByName.set(c.name, def.oracleId);
		}
	} else {
		for await (const raw of readBulk(args.bulk!)) {
			if (NON_GAME_LAYOUTS.has(raw.layout || '')) continue;
			const card: ScryfallCard = normalizeScryfallCard(raw);
			const def = compileCard(card);
			seenOracleIds.set(def.oracleId, def);
			if (!bulkOracleByName.has(card.name)) bulkOracleByName.set(card.name, def.oracleId);
			if (raw.name && !bulkOracleByName.has(String(raw.name))) {
				bulkOracleByName.set(String(raw.name), def.oracleId);
			}
			if (card.faces && card.faces.length > 0 && !bulkOracleByName.has(card.faces[0].name)) {
				bulkOracleByName.set(card.faces[0].name, def.oracleId);
			}
		}
	}

	for (const def of seenOracleIds.values()) {
		compiledDefs.push(def);
	}
	compiledDefs.sort((a, b) => asciiSort(a.oracleId, b.oracleId) || asciiSort(a.name, b.name));

	// Pass 1: discover all interned strings and verify all keys are consumed.
	const interner = new Interner();
	for (const def of compiledDefs) {
		translateCardDef(def, interner);
	}
	const tables = interner.freeze();

	// Pass 2: emit final CardDefs with canonical ASCII-sorted InternTables IDs.
	const cards = compiledDefs.map((def) => translateCardDef(def, interner));
	const exportedOracleSet = new Set(cards.map((c) => c.oracle_id));

	const strictPrecons =
		args.precons ||
		args.strictPrecons ||
		args.bulk === DEFAULT_BULK_PATH ||
		cards.length >= FULL_BULK_CARD_THRESHOLD;

	// Build DeckDefs: all 41 precon decks are strictly required for --precons, --strict-precons,
	// or full bulk corpora (>= 20k cards); synthetic/subset --bulk runs emit only fully present decks.
	const decks: Array<{
		id: string;
		name: string;
		commanders: string[];
		cards: Array<{ oracle_id: string; count: number }>;
	}> = [];

	for (const deck of PRECON_DECKS) {
		const tryResolveOracleId = (card: ScryfallCard): string | null => {
			if (args.precons) {
				const oid = card.oracleId ?? card.id;
				if (!exportedOracleSet.has(oid)) {
					if (strictPrecons) {
						throw new Error(`Precon deck "${deck.id}" card "${card.name}" (${oid}) missing from exported cards`);
					}
					return null;
				}
				return oid;
			}
			const oid = card.oracleId ?? bulkOracleByName.get(card.name);
			if (!oid || !exportedOracleSet.has(oid)) {
				if (strictPrecons) {
					throw new Error(`Precon deck "${deck.id}" card "${card.name}" could not be resolved to bulk oracle_id`);
				}
				return null;
			}
			return oid;
		};

		let complete = true;
		const commanders: string[] = [];
		for (const cmd of deck.commanders) {
			const oid = tryResolveOracleId(cmd);
			if (!oid) {
				complete = false;
				break;
			}
			commanders.push(oid);
		}
		if (!complete) continue;

		const entryCounts = new Map<string, number>();
		for (const entry of deck.cards) {
			const oid = tryResolveOracleId(entry.card);
			if (!oid) {
				complete = false;
				break;
			}
			entryCounts.set(oid, (entryCounts.get(oid) ?? 0) + entry.quantity);
		}
		if (!complete) continue;

		if (deck.companion) {
			const oid = tryResolveOracleId(deck.companion);
			if (!oid) continue;
			entryCounts.set(oid, (entryCounts.get(oid) ?? 0) + 1);
		}

		const deckCards = [...entryCounts.entries()]
			.sort(([a], [b]) => asciiSort(a, b))
			.map(([oracle_id, count]) => ({ oracle_id, count }));

		decks.push({
			id: deck.id,
			name: deck.name,
			commanders,
			cards: deckCards
		});
	}

	const bundle = {
		ir_version: IR_V2_VERSION,
		source_compiler_version: COMPILER_VERSION,
		tables,
		cards,
		decks
	};

	const json = args.pretty ? JSON.stringify(bundle, null, 2) : JSON.stringify(bundle);
	writeFileSync(args.out, json, 'utf8');

	const supported = cards.filter((c) => c.fully_supported).length;
	const elapsed = Date.now() - startMs;
	console.log(
		`Exported ${cards.length} cards (${supported} fully supported), ${decks.length} decks, ` +
			`tables(subtypes=${tables.subtypes.length}, counters=${tables.counters.length}, keywords=${tables.keywords.length}) ` +
			`to ${args.out} in ${elapsed} ms`
	);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
