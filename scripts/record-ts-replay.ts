#!/usr/bin/env node
/**
 * Deterministic TypeScript replay recorder for mtg-engine Phase 0–2 differential testing.
 *
 * Emits TsReplayTrace JSON matching crates/mtg-engine/src/replay.rs (`#[serde(deny_unknown_fields)]`).
 * Runs with `isBot = false` during createInitialGameState and every applyGameAction call so
 * mulligans, combat declarations, and prompts are captured as explicit steps.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname } from 'node:path';

import type {
	CardInstance,
	ChoiceAnswer,
	GameActionPayload,
	GameState,
	LobbyRulesConfig,
	LobbySeat,
	MagicDeck,
	ScryfallCard,
	ZoneType
} from '../src/lib/magic/types.ts';

interface CliArgs {
	mode: '1v1' | '4p';
	seed: number;
	decks: string[];
	maxSteps: number;
	out: string;
}

interface TsReplayRules {
	startingLife: number;
	commander: boolean;
	freeFirstMulligan: boolean;
}

interface TsReplaySeat {
	seat: number;
	deckId: string;
	commanders: string[];
	libraryOrderInitial: string[];
	handInitial: string[];
}

interface ZoneSlotLocator {
	seat: number;
	zone: ZoneType;
	zoneIndex: number;
	oracleId: string;
	initialCardOrdinal?: number;
	tokenSeq?: number;
}

interface TsZoneCounts {
	library: number;
	hand: number;
	battlefield: number;
	graveyard: number;
	exile: number;
	command: number;
}

interface TsBattlefieldEntryDigest {
	oracleId: string;
	tapped: boolean;
	pt: [number, number] | null;
	types: string[];
	keywords: string[];
	counters: Array<[string, number]>;
	damageMarked: number;
	attachedToOracleId: string | null;
}

interface TsPlayerDigest {
	seat: number;
	life: number;
	lost: boolean;
	poison: number;
	energy: number;
	manaPool: [number, number, number, number, number, number];
	zoneCounts: TsZoneCounts;
	handOracleIds: string[];
	battlefield: TsBattlefieldEntryDigest[];
}

interface TsStepDigest {
	turnNumber: number;
	activeSeat: number;
	prioritySeat: number;
	phase: string;
	stackDepth: number;
	pendingPromptKind: string | null;
	players: TsPlayerDigest[];
}

interface TsReplayStep {
	stepIndex: number;
	actorSeat: number;
	action: GameActionPayload;
	objectLocators: Record<string, ZoneSlotLocator>;
	digestAfter: TsStepDigest;
}

interface TsReplayTrace {
	formatVersion: number;
	compilerVersion: number;
	seed: number;
	postInitRngState: number;
	rules: TsReplayRules;
	seats: TsReplaySeat[];
	steps: TsReplayStep[];
}

function failCli(message: string): never {
	process.stderr.write(`Error: ${message}\n`);
	process.exit(1);
}

function parseU32(raw: string, flag: string): number {
	if (!/^\d+$/.test(raw)) {
		failCli(`${flag} must be an unsigned 32-bit integer, got "${raw}"`);
	}
	const val = Number(raw);
	if (!Number.isInteger(val) || val < 0 || val > 0xffffffff) {
		failCli(`${flag} out of u32 range [0, 4294967295], got "${raw}"`);
	}
	return val >>> 0;
}

function parsePositiveInt(raw: string, flag: string): number {
	if (!/^\d+$/.test(raw)) {
		failCli(`${flag} must be a positive integer, got "${raw}"`);
	}
	const val = Number(raw);
	if (!Number.isSafeInteger(val) || val <= 0) {
		failCli(`${flag} must be a positive integer, got "${raw}"`);
	}
	return val;
}

function parseArgs(argv: string[]): CliArgs {
	let modeRaw: string | undefined;
	let seedRaw: string | undefined;
	let decksRaw: string | undefined;
	let maxStepsRaw: string | undefined;
	let outRaw: string | undefined;

	const takeValue = (idx: number, flag: string): string => {
		if (idx + 1 >= argv.length) {
			failCli(`Missing value for ${flag}`);
		}
		return argv[idx + 1]!;
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!;
		if (arg === '--mode') {
			modeRaw = takeValue(i, arg);
			i += 1;
		} else if (arg.startsWith('--mode=')) {
			modeRaw = arg.slice('--mode='.length);
		} else if (arg === '--seed') {
			seedRaw = takeValue(i, arg);
			i += 1;
		} else if (arg.startsWith('--seed=')) {
			seedRaw = arg.slice('--seed='.length);
		} else if (arg === '--decks') {
			decksRaw = takeValue(i, arg);
			i += 1;
		} else if (arg.startsWith('--decks=')) {
			decksRaw = arg.slice('--decks='.length);
		} else if (arg === '--max-steps') {
			maxStepsRaw = takeValue(i, arg);
			i += 1;
		} else if (arg.startsWith('--max-steps=')) {
			maxStepsRaw = arg.slice('--max-steps='.length);
		} else if (arg === '--out') {
			outRaw = takeValue(i, arg);
			i += 1;
		} else if (arg.startsWith('--out=')) {
			outRaw = arg.slice('--out='.length);
		} else {
			failCli(`Unknown argument "${arg}"`);
		}
	}

	if (modeRaw !== '1v1' && modeRaw !== '4p') {
		failCli(`--mode must be "1v1" or "4p", got "${modeRaw ?? '(missing)'}"`);
	}
	if (!outRaw || outRaw.trim().length === 0) {
		failCli('--out <path> is required');
	}

	const expectedSeatCount = modeRaw === '1v1' ? 2 : 4;
	const defaultDecks =
		modeRaw === '1v1'
			? ['precon_lathril', 'precon_veyran']
			: ['precon_atraxa', 'precon_lathril', 'precon_veyran', 'precon_ur_dragon'];

	const decks = decksRaw
		? decksRaw
				.split(',')
				.map((s) => s.trim())
				.filter((s) => s.length > 0)
		: defaultDecks;

	if (decks.length !== expectedSeatCount) {
		failCli(`--decks for mode "${modeRaw}" requires ${expectedSeatCount} deck IDs, got ${decks.length}`);
	}

	const seed = seedRaw !== undefined ? parseU32(seedRaw, '--seed') : modeRaw === '1v1' ? 42 : 99;
	const maxSteps =
		maxStepsRaw !== undefined
			? parsePositiveInt(maxStepsRaw, '--max-steps')
			: modeRaw === '1v1'
				? 220
				: 450;

	return {
		mode: modeRaw,
		seed,
		decks,
		maxSteps,
		out: outRaw
	};
}

// Install ESM load hook BEFORE importing engine.ts/ai.ts so applyGameAction calls
// (including internal ai.ts calls) are intercepted and forced to run with isBot = false.
registerHooks({
	load(url, context, nextLoad) {
		const res = nextLoad(url, context);
		if (url.endsWith('/src/lib/magic/engine.ts') && res.source) {
			const src =
				typeof res.source === 'string' ? res.source : Buffer.from(res.source).toString('utf8');
			const marker = 'export function applyGameAction(';
			if (!src.includes(marker)) {
				throw new Error(`Could not patch ${url}: "${marker}" not found`);
			}
			const patched =
				src.replace(marker, 'function __origApplyGameAction(') +
				`\nexport function applyGameAction(state: GameState, actorId: string, action: GameActionPayload): { ok: boolean; error?: string } {\n` +
				`  const hook = (globalThis as Record<string, unknown>).__mtgReplayApplyHook as\n` +
				`    | ((orig: typeof __origApplyGameAction, s: GameState, a: string, act: GameActionPayload) => { ok: boolean; error?: string })\n` +
				`    | undefined;\n` +
				`  return hook ? hook(__origApplyGameAction, state, actorId, action) : __origApplyGameAction(state, actorId, action);\n` +
				`}\n`;
			return { ...res, source: patched };
		}
		return res;
	}
});

interface OriginInfo {
	initialCardOrdinal?: number;
	tokenSeq?: number;
}

const SUPERTYPE_WORDS = new Set([
	'Basic',
	'Legendary',
	'Snow',
	'World',
	'Ongoing',
	'Elite',
	'Host',
	'Token'
]);

const MANA_ORDER = ['W', 'U', 'B', 'R', 'G', 'C'] as const;
const PLAYER_ZONES: ReadonlyArray<Exclude<ZoneType, 'stack'>> = [
	'library',
	'hand',
	'battlefield',
	'graveyard',
	'exile',
	'command'
];

function asciiSort(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function resolveOracleId(card: ScryfallCard): string {
	return card.oracleId ?? card.id;
}

function normalizeDeck(deck: MagicDeck, includeCommanders: boolean): MagicDeck {
	if (deck.companion) {
		throw new Error(`Precon deck "${deck.id}" has a companion, which is not yet supported in replay parity`);
	}
	const merged = new Map<string, { quantity: number; card: ScryfallCard }>();
	for (const entry of deck.cards) {
		const oid = resolveOracleId(entry.card);
		const prev = merged.get(oid);
		if (prev) {
			prev.quantity += entry.quantity;
		} else {
			merged.set(oid, { quantity: entry.quantity, card: entry.card });
		}
	}
	const sortedCards = [...merged.entries()]
		.sort(([a], [b]) => asciiSort(a, b))
		.map(([, v]) => ({ quantity: v.quantity, card: v.card }));

	const commanders = includeCommanders ? [...deck.commanders] : [];
	const mainCount = sortedCards.reduce((sum, e) => sum + e.quantity, 0);
	return {
		...deck,
		commanders,
		cards: sortedCards,
		cardCount: commanders.length + mainCount
	};
}

function assignInitialOrigins(state: GameState, origins: Map<string, OriginInfo>): void {
	let ordinal = 0;
	for (const p of state.players) {
		for (const c of p.command) {
			origins.set(c.instanceId, { initialCardOrdinal: ordinal++ });
		}
		for (const c of p.hand) {
			origins.set(c.instanceId, { initialCardOrdinal: ordinal++ });
		}
		for (const c of p.library) {
			origins.set(c.instanceId, { initialCardOrdinal: ordinal++ });
		}
	}
}

function registerNewInstances(
	state: GameState,
	origins: Map<string, OriginInfo>,
	nextTokenSeq: { value: number }
): void {
	for (const p of state.players) {
		for (const z of PLAYER_ZONES) {
			for (const c of p[z]) {
				if (!origins.has(c.instanceId)) {
					origins.set(c.instanceId, { tokenSeq: nextTokenSeq.value++ });
				}
			}
		}
	}
	for (const s of state.stack) {
		if (s.sourceInstanceId && !origins.has(s.sourceInstanceId)) {
			origins.set(s.sourceInstanceId, { tokenSeq: nextTokenSeq.value++ });
		}
	}
}

function collectActionObjectIds(state: GameState, action: GameActionPayload): string[] {
	const playerIds = new Set(state.players.map((p) => p.playerId));
	const collected = new Set<string>();
	const addId = (id: unknown): void => {
		if (typeof id === 'string' && id.length > 0 && !playerIds.has(id)) {
			collected.add(id);
		}
	};

	const a = action as Record<string, unknown>;
	addId(a.instanceId);
	addId(a.keepInstanceId);
	addId(a.commanderInstanceId);

	for (const key of ['instanceIds', 'topInstanceIds', 'bottomInstanceIds', 'craftMaterialIds']) {
		const arr = a[key];
		if (Array.isArray(arr)) {
			for (const id of arr) addId(id);
		}
	}

	if (Array.isArray(a.targets)) {
		for (const t of a.targets as Array<{ kind?: string; id?: string }>) {
			if (t && t.kind !== 'player') addId(t.id);
		}
	}

	if (a.targetDivisions && typeof a.targetDivisions === 'object') {
		for (const k of Object.keys(a.targetDivisions as Record<string, unknown>)) {
			addId(k);
		}
	}

	if (Array.isArray(a.assignments)) {
		for (const item of a.assignments as Array<Record<string, unknown>>) {
			if (!item) continue;
			addId(item.attackerInstanceId);
			addId(item.blockerInstanceId);
			addId(item.defenderPlaneswalkerId);
			addId(item.defenderBattleId);
		}
	}

	if (Array.isArray(a.bands)) {
		for (const band of a.bands as unknown[]) {
			if (Array.isArray(band)) {
				for (const id of band) addId(id);
			}
		}
	}

	if (a.costPayment && typeof a.costPayment === 'object') {
		const cp = a.costPayment as { objects?: unknown; counterDistribution?: unknown };
		if (Array.isArray(cp.objects)) {
			for (const group of cp.objects) {
				if (Array.isArray(group)) {
					for (const id of group) addId(id);
				}
			}
		}
		if (cp.counterDistribution && typeof cp.counterDistribution === 'object') {
			for (const k of Object.keys(cp.counterDistribution as Record<string, unknown>)) {
				addId(k);
			}
		}
	}

	if (a.costAidIds && typeof a.costAidIds === 'object') {
		for (const list of Object.values(a.costAidIds as Record<string, unknown>)) {
			if (Array.isArray(list)) {
				for (const id of list) addId(id);
			}
		}
	}

	if (a.answer && typeof a.answer === 'object') {
		const ans = a.answer as ChoiceAnswer;
		if (ans.kind === 'chooseObjects') {
			for (const id of ans.objectIds) addId(id);
		} else if (ans.kind === 'orderObjects') {
			for (const id of ans.topIds) addId(id);
			if (ans.bottomIds) {
				for (const id of ans.bottomIds) addId(id);
			}
		}
	}

	if (Array.isArray(a.operations)) {
		for (const op of a.operations as Array<{ targetId?: unknown }>) {
			if (op) addId(op.targetId);
		}
	}

	return [...collected];
}

function resolveObjectLocator(
	state: GameState,
	id: string,
	origins: Map<string, OriginInfo>
): ZoneSlotLocator {
	for (const p of state.players) {
		for (const zoneName of PLAYER_ZONES) {
			const list = p[zoneName];
			const idx = list.findIndex((c) => c.instanceId === id);
			if (idx >= 0) {
				const inst = list[idx]!;
				const origin = origins.get(inst.instanceId);
				return {
					seat: p.seatIndex,
					zone: zoneName,
					zoneIndex: idx,
					oracleId: resolveOracleId(inst.card),
					...(origin?.initialCardOrdinal !== undefined
						? { initialCardOrdinal: origin.initialCardOrdinal }
						: {}),
					...(origin?.tokenSeq !== undefined ? { tokenSeq: origin.tokenSeq } : {})
				};
			}
		}
	}

	for (let sIdx = 0; sIdx < state.stack.length; sIdx++) {
		const item = state.stack[sIdx]!;
		if (item.id === id || item.sourceInstanceId === id) {
			const ownerPlayer =
				state.players.find((p) => p.playerId === (item.ownerId ?? item.controllerId)) ??
				state.players[0]!;
			const origin = origins.get(item.sourceInstanceId) ?? origins.get(item.id);
			return {
				seat: ownerPlayer.seatIndex,
				zone: 'stack',
				zoneIndex: sIdx,
				oracleId: resolveOracleId(item.card),
				...(origin?.initialCardOrdinal !== undefined
					? { initialCardOrdinal: origin.initialCardOrdinal }
					: {}),
				...(origin?.tokenSeq !== undefined ? { tokenSeq: origin.tokenSeq } : {})
			};
		}
	}

	throw new Error(
		`Could not locate object "${id}" in GameState at turn ${state.turnNumber} phase ${state.phase}`
	);
}

function extractTypesFromTypeLine(effectiveTypeLine: string): string[] {
	const left = effectiveTypeLine.split(/\s*—\s*|\s+--\s+/)[0] ?? '';
	const seen = new Set<string>();
	const types: string[] = [];
	for (const word of left.trim().split(/\s+/)) {
		if (!word || SUPERTYPE_WORDS.has(word) || seen.has(word)) continue;
		seen.add(word);
		types.push(word);
	}
	return types;
}

function findCardOracleIdInState(state: GameState, instanceId: string): string | null {
	for (const p of state.players) {
		for (const zoneName of PLAYER_ZONES) {
			const found = p[zoneName].find((c) => c.instanceId === instanceId);
			if (found) return resolveOracleId(found.card);
		}
	}
	return null;
}
async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));

	const [
		engineMod,
		aiMod,
		preconsMod,
		compilerMod,
		choicesMod,
		facesMod,
		scryfallMod
	] = await Promise.all([
		import('../src/lib/magic/engine.ts'),
		import('../src/lib/magic/ai.ts'),
		import('../src/lib/magic/precons.ts'),
		import('../src/lib/magic/compiler/index.ts'),
		import('../src/lib/magic/runtime/choices.ts'),
		import('../src/lib/magic/runtime/faces.ts'),
		import('../src/lib/magic/scryfall.ts')
	]);

	const { applyGameAction, createInitialGameState, evaluatePermanent } = engineMod;
	const { executeBotStep } = aiMod;
	const { PRECON_DECKS } = preconsMod;
	const { COMPILER_VERSION } = compilerMod;
	const { chooseBotAnswer } = choicesMod;
	const { instanceFaceOptions, resolveObjectFaces } = facesMod;
	const { effectiveCardForObject } = scryfallMod;

	const includeCommanders = args.mode === '4p';
	const deckById = new Map<string, MagicDeck>(PRECON_DECKS.map((d) => [d.id, d]));
	const decksBySeat = new Map<number, MagicDeck>();
	const lobbySeats: LobbySeat[] = [];

	for (let i = 0; i < args.decks.length; i++) {
		const deckId = args.decks[i]!;
		const rawDeck = deckById.get(deckId);
		if (!rawDeck) {
			failCli(`Unknown precon deck ID "${deckId}"`);
		}
		const normalized = normalizeDeck(rawDeck, includeCommanders);
		decksBySeat.set(i, normalized);
		lobbySeats.push({
			seatIndex: i,
			userId: `seat_${i}`,
			username: `Seat ${i}`,
			avatarUrl: '',
			isBot: false,
			deckId: normalized.id,
			deckName: normalized.name,
			commanderNames: normalized.commanders.map((c) => c.name),
			commanderArtUrl: '',
			colorIdentity: [...normalized.colorIdentity],
			isDeckLegal: true,
			ready: true,
			lastHeartbeat: 0
		});
	}

	const lobbyRules: LobbyRulesConfig =
		args.mode === '1v1'
			? {
					startingLife: 20,
					commanderDamageLethal: 0,
					commanderTaxIncrement: 2,
					poisonLethal: 10,
					mulliganRule: 'london_standard',
					deckValidationMode: 'rule0_relaxed',
					turnTimerSeconds: 0,
					firstTurnDraw: false,
					maxHandSize: 7,
					maxPlayers: 2,
					allowUnsupportedCards: true,
					botSpeed: 'instant'
				}
			: {
					startingLife: 40,
					commanderDamageLethal: 21,
					commanderTaxIncrement: 2,
					poisonLethal: 10,
					mulliganRule: 'london_1free',
					deckValidationMode: 'strict_commander',
					turnTimerSeconds: 0,
					firstTurnDraw: true,
					maxHandSize: 7,
					maxPlayers: 4,
					allowUnsupportedCards: true,
					botSpeed: 'instant'
				};

	const origRandom = Math.random;
	const seedU32 = args.seed >>> 0;
	Math.random = () => seedU32 / 0x100000000;
	let state: GameState;
	try {
		state = createInitialGameState('replay_lobby', lobbySeats, decksBySeat, lobbyRules);
	} finally {
		Math.random = origRandom;
	}

	for (const p of state.players) {
		p.isBot = false;
	}

	const postInitRngState = (state.rngState ?? 0) >>> 0;
	const origins = new Map<string, OriginInfo>();
	const nextTokenSeq = { value: 0 };
	assignInitialOrigins(state, origins);

	const seatsTrace: TsReplaySeat[] = state.players.map((p, idx) => ({
		seat: p.seatIndex,
		deckId: args.decks[idx]!,
		commanders: decksBySeat.get(idx)!.commanders.map(resolveOracleId),
		libraryOrderInitial: [...p.hand, ...p.library].map((c) => resolveOracleId(c.card)),
		handInitial: p.hand.map((c) => resolveOracleId(c.card))
	}));

	const extractDigestAfter = (st: GameState): TsStepDigest => {
		const activeSeat = st.players[st.activePlayerIndex]?.seatIndex ?? 0;
		const prioritySeat = st.players[st.priorityPlayerIndex]?.seatIndex ?? 0;
		const players: TsPlayerDigest[] = st.players.map((p) => {
			const manaPool: [number, number, number, number, number, number] = [
				p.manaPool?.W ?? 0,
				p.manaPool?.U ?? 0,
				p.manaPool?.B ?? 0,
				p.manaPool?.R ?? 0,
				p.manaPool?.G ?? 0,
				p.manaPool?.C ?? 0
			];
			const battlefield: TsBattlefieldEntryDigest[] = p.battlefield.map((perm) => {
				const ev = evaluatePermanent(st, perm);
				const pt: [number, number] | null = ev.isCreature
					? [ev.breakdown.effectivePower ?? 0, ev.unclampedToughness ?? 0]
					: null;
				const counters = Object.entries(perm.counters ?? {})
					.filter(([, count]) => typeof count === 'number' && count > 0)
					.sort(([a], [b]) => asciiSort(a, b))
					.map(([kind, count]) => [kind, count] as [string, number]);
				return {
					oracleId: resolveOracleId(perm.card),
					tapped: Boolean(perm.tapped),
					pt,
					types: extractTypesFromTypeLine(ev.effectiveTypeLine),
					keywords: [...new Set(ev.activeKeywords)].sort(asciiSort),
					counters,
					damageMarked: perm.damageMarked ?? 0,
					attachedToOracleId: perm.attachedToId
						? findCardOracleIdInState(st, perm.attachedToId)
						: null
				};
			});
			return {
				seat: p.seatIndex,
				life: p.life,
				lost: Boolean(p.lost),
				poison: p.poison ?? 0,
				energy: p.energyCounters ?? 0,
				manaPool,
				zoneCounts: {
					library: p.library.length,
					hand: p.hand.length,
					battlefield: p.battlefield.length,
					graveyard: p.graveyard.length,
					exile: p.exile.length,
					command: p.command.length
				},
				handOracleIds: p.hand.map((c) => resolveOracleId(c.card)),
				battlefield
			};
		});

		return {
			turnNumber: st.turnNumber,
			activeSeat,
			prioritySeat,
			phase: st.phase,
			stackDepth: st.stack.length,
			pendingPromptKind: st.pendingPrompts[0]?.kind ?? null,
			players
		};
	};

	const steps: TsReplayStep[] = [];
	let hookDepth = 0;

	(globalThis as Record<string, unknown>).__mtgReplayApplyHook = (
		origApply: (st: GameState, actorId: string, action: GameActionPayload) => { ok: boolean; error?: string },
		st: GameState,
		actorId: string,
		action: GameActionPayload
	): { ok: boolean; error?: string } => {
		for (const p of st.players) {
			p.isBot = false;
		}
		const isOutermost = hookDepth === 0;
		const locators: Record<string, ZoneSlotLocator> = {};
		let actorSeat = 0;
		let actionCopy: GameActionPayload = action;

		if (isOutermost) {
			const actor = st.players.find((p) => p.playerId === actorId);
			if (!actor) {
				throw new Error(`Unknown actorId "${actorId}" in applyGameAction`);
			}
			actorSeat = actor.seatIndex;
			actionCopy = structuredClone(action);
			for (const oid of collectActionObjectIds(st, actionCopy)) {
				locators[oid] = resolveObjectLocator(st, oid, origins);
			}
		}

		hookDepth += 1;
		let res: { ok: boolean; error?: string };
		try {
			res = origApply(st, actorId, action);
		} finally {
			hookDepth -= 1;
		}

		for (const p of st.players) {
			p.isBot = false;
		}

		if (isOutermost && res.ok) {
			registerNewInstances(st, origins, nextTokenSeq);
			for (const p of st.players) {
				for (const perm of p.battlefield) {
					if (!Object.prototype.hasOwnProperty.call(locators, perm.instanceId)) {
						locators[perm.instanceId] = resolveObjectLocator(st, perm.instanceId, origins);
					}
					if (
						perm.attachedToId &&
						!Object.prototype.hasOwnProperty.call(locators, perm.attachedToId)
					) {
						locators[perm.attachedToId] = resolveObjectLocator(st, perm.attachedToId, origins);
					}
				}
			}
			const sortedLocators: Record<string, ZoneSlotLocator> = {};
			for (const k of Object.keys(locators).sort(asciiSort)) {
				sortedLocators[k] = locators[k]!;
			}
			steps.push({
				stepIndex: steps.length,
				actorSeat,
				action: actionCopy,
				objectLocators: sortedLocators,
				digestAfter: extractDigestAfter(st)
			});
		}

		return res;
	};

	const countHandLands = (hand: CardInstance[]): number =>
		hand.filter((c) =>
			resolveObjectFaces(effectiveCardForObject(c), instanceFaceOptions(c, 'hand')).types.includes(
				'Land'
			)
		).length;

	// Drive opening mulligans explicitly with isBot = false.
	let mulliganSafety = 0;
	while (state.status === 'mulligan') {
		if (++mulliganSafety > 64) {
			throw new Error('Mulligan loop exceeded safety cap');
		}
		const pr = state.pendingPrompts[0];
		if (!pr) {
			throw new Error('Game stuck in mulligan status with no pendingPrompts');
		}
		const actor = state.players.find((p) => p.playerId === pr.playerId);
		if (!actor) {
			throw new Error(`Mulligan prompt references unknown player "${pr.playerId}"`);
		}
		if (pr.kind === 'mulligan') {
			const landCount = countHandLands(actor.hand);
			const shouldMulligan = actor.mulliganCount < 2 && (landCount < 2 || landCount > 5);
			const res = applyGameAction(state, actor.playerId, {
				type: shouldMulligan ? 'mulligan_take' : 'mulligan_keep'
			});
			if (!res.ok) {
				throw new Error(`Mulligan action failed for ${actor.playerId}: ${res.error}`);
			}
		} else if (pr.kind === 'london_bottom') {
			const required = pr.countRequired ?? 1;
			const landCount = countHandLands(actor.hand);
			const scored = actor.hand
				.map((c) => {
					const isLand = resolveObjectFaces(
						effectiveCardForObject(c),
						instanceFaceOptions(c, 'hand')
					).types.includes('Land');
					const priority =
						landCount > 3 && isLand
							? 1000
							: isLand
								? -100
								: c.card.cmc;
					return { id: c.instanceId, priority };
				})
				.sort((a, b) => b.priority - a.priority);
			const instanceIds = scored.slice(0, required).map((x) => x.id);
			const res = applyGameAction(state, actor.playerId, {
				type: 'london_bottom',
				instanceIds
			});
			if (!res.ok) {
				throw new Error(`london_bottom failed for ${actor.playerId}: ${res.error}`);
			}
		} else {
			const answer = chooseBotAnswer(state, actor, pr);
			const res = applyGameAction(state, actor.playerId, {
				type: 'choice',
				promptId: pr.id,
				answer
			});
			if (!res.ok) {
				throw new Error(`Pre-game prompt choice failed for ${actor.playerId}: ${res.error}`);
			}
		}
	}

	// Drive active gameplay with isBot = false everywhere.
	let gameplaySteps = 0;
	while (state.status === 'active' && gameplaySteps < args.maxSteps) {
		for (const p of state.players) {
			p.isBot = false;
		}
		if (state.pendingPrompts.length > 0) {
			const pr = state.pendingPrompts[0]!;
			const promptPlayer = state.players.find((p) => p.playerId === pr.playerId);
			if (!promptPlayer) {
				throw new Error(`Prompt references unknown player "${pr.playerId}"`);
			}
			const answer = chooseBotAnswer(state, promptPlayer, pr);
			const res = applyGameAction(state, promptPlayer.playerId, {
				type: 'choice',
				promptId: pr.id,
				answer
			});
			if (!res.ok) {
				throw new Error(
					`Prompt choice failed at step ${steps.length} (${pr.kind}): ${res.error}`
				);
			}
			gameplaySteps += 1;
			continue;
		}

		const priorityPlayer = state.players[state.priorityPlayerIndex];
		const activePlayer = state.players[state.activePlayerIndex];
		if (!priorityPlayer || !activePlayer || priorityPlayer.lost) {
			break;
		}

		const stepsBefore = steps.length;
		const botRes = executeBotStep(state, priorityPlayer, activePlayer);
		if (botRes === 'none' || steps.length === stepsBefore) {
			throw new Error(
				`executeBotStep stalled at step ${steps.length} (turn ${state.turnNumber}, phase ${state.phase}, priority ${priorityPlayer.playerId})`
			);
		}
		gameplaySteps += 1;
	}

	const trace: TsReplayTrace = {
		formatVersion: 1,
		compilerVersion: COMPILER_VERSION,
		seed: seedU32,
		postInitRngState,
		rules: {
			startingLife: lobbyRules.startingLife,
			commander: includeCommanders,
			freeFirstMulligan: args.mode === '4p'
		},
		seats: seatsTrace,
		steps
	};

	mkdirSync(dirname(args.out), { recursive: true });
	writeFileSync(args.out, JSON.stringify(trace, null, 2) + '\n', 'utf8');
	console.log(
		`Recorded ${args.mode} replay (${steps.length} steps, seed=${seedU32}, end=T${state.turnNumber} ${state.phase}) to ${args.out}`
	);
}

main().catch((err) => {
	process.stderr.write(`${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
	process.exit(1);
});
