import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { runAutomatedPriorityAndBots } from './ai.ts';
import { applyGameAction, createCardInstance, createInitialGameState } from './engine.ts';
import { PRECON_DECKS } from './precons.ts';
import { sanitizeGameStateForViewer } from './runtime/viewerRedaction.ts';
import { shouldAutoPassPriority } from './smartPass.ts';
import { DEFAULT_LOBBY_RULES, type GamePhase, type GameState, type LobbySeat, type ScryfallCard, type StackItem } from './types.ts';

function card(name: string, typeLine: string, extra: Partial<ScryfallCard> = {}): ScryfallCard {
	return {
		id: `t_${name}`, name, typeLine, manaCost: '', cmc: 0, oracleText: '', colors: [], colorIdentity: [],
		keywords: [], imageUrl: '', artCropUrl: '', legalCommander: false, ...extra
	} as ScryfallCard;
}

const BEAR = card('Test Bear', 'Creature — Bear', { power: '2', toughness: '2' });
const TRICK = card('Test Trick', 'Instant', { manaCost: '{0}', oracleText: 'You gain 3 life.' });

/** Two humans, so nothing moves unless a player passes. Empty zones apart from libraries. */
function game(phase: GamePhase, activeIdx = 0): GameState {
	const seats = [0, 1].map(
		(i): LobbySeat => ({
			seatIndex: i, userId: `u${i}`, username: `P${i}`, avatarUrl: '', isBot: false, isGuest: false,
			ready: true, deckId: PRECON_DECKS[i].id, deckName: '', commanderNames: [], lastHeartbeat: 0
		}) as unknown as LobbySeat
	);
	const state = createInitialGameState('T', seats, new Map(seats.map((s, i) => [s.seatIndex, PRECON_DECKS[i]])), DEFAULT_LOBBY_RULES);
	state.status = 'active';
	state.pendingPrompts = [];
	for (const p of state.players) {
		p.hasKeptHand = true;
		p.hand = [];
		p.battlefield = [];
		p.command = [];
	}
	state.phase = phase;
	state.turnNumber = 3;
	state.activePlayerIndex = activeIdx;
	state.priorityPlayerIndex = activeIdx;
	state.passedPriorityPlayerIds = [];
	return state;
}

function give(state: GameState, idx: number, zone: 'hand' | 'battlefield', c: ScryfallCard) {
	const p = state.players[idx];
	const inst = createCardInstance(c, p.playerId, zone);
	inst.summoningSick = false;
	p[zone] = [...p[zone], inst];
	return inst;
}

function act(state: GameState, idx: number, action: Parameters<typeof applyGameAction>[2]) {
	const res = applyGameAction(state, state.players[idx].playerId, action);
	assert.equal(res.error, undefined);
	runAutomatedPriorityAndBots(state);
}

function hold(state: GameState, idx: number, inst: { instanceId: string }) {
	const res = applyGameAction(state, state.players[idx].playerId, { type: 'hold_card', instanceId: inst.instanceId, hold: true });
	assert.equal(res.error, undefined);
}

describe('smart pass', () => {
	it('runs upkeep and draw by itself and stops in main phase 1', () => {
		const state = game('upkeep');
		runAutomatedPriorityAndBots(state);
		assert.equal(state.phase, 'main1');
		assert.equal(state.priorityPlayerIndex, 0);
	});

	it('goes from main 1 to attackers when something can attack', () => {
		const state = game('main1');
		give(state, 0, 'battlefield', BEAR);
		act(state, 0, { type: 'pass_priority' });
		assert.equal(state.phase, 'declare_attackers');
		act(state, 0, { type: 'pass_priority' });
		assert.equal(state.phase, 'main2');
	});

	it('skips attackers when nothing can attack', () => {
		const state = game('main1');
		give(state, 0, 'battlefield', BEAR).summoningSick = true;
		act(state, 0, { type: 'pass_priority' });
		assert.equal(state.phase, 'main2');
	});

	it('stops the defender for blocks, then deals damage without more passes', () => {
		const state = game('declare_attackers');
		state.combat.awaitingAttackersDeclaration = true;
		const bear = give(state, 0, 'battlefield', BEAR);
		give(state, 1, 'battlefield', BEAR);
		const life = state.players[1].life;
		act(state, 0, {
			type: 'declare_attackers',
			assignments: [{ attackerInstanceId: bear.instanceId, defenderPlayerId: state.players[1].playerId }]
		});
		assert.equal(state.phase, 'declare_blockers');
		assert.equal(state.priorityPlayerIndex, 1);
		act(state, 1, { type: 'declare_blockers', assignments: [] });
		assert.equal(state.phase, 'main2');
		assert.equal(state.players[1].life, life - 2);
	});

	it("doesn't ask for blocks when nothing can block", () => {
		const attack = (blocker: ScryfallCard | null, attacker = BEAR) => {
			const state = game('declare_attackers');
			state.combat.awaitingAttackersDeclaration = true;
			const inst = give(state, 0, 'battlefield', attacker);
			if (blocker) give(state, 1, 'battlefield', blocker);
			const life = state.players[1].life;
			act(state, 0, {
				type: 'declare_attackers',
				assignments: [{ attackerInstanceId: inst.instanceId, defenderPlayerId: state.players[1].playerId }]
			});
			return [state.phase, life - state.players[1].life];
		};
		const flyer = card('Test Bird', 'Creature — Bird', { power: '2', toughness: '2', keywords: ['Flying'], oracleText: 'Flying' });
		assert.deepEqual(attack(null), ['main2', 2]);
		assert.deepEqual(attack(BEAR, flyer), ['main2', 2]);
		assert.deepEqual(attack(BEAR), ['declare_blockers', 0]);
	});

	it('gives the attacker a chance to cast a trick after blocks', () => {
		const state = game('declare_attackers');
		state.combat.awaitingAttackersDeclaration = true;
		const bear = give(state, 0, 'battlefield', BEAR);
		hold(state, 0, give(state, 0, 'hand', TRICK));
		give(state, 1, 'battlefield', BEAR);
		act(state, 0, {
			type: 'declare_attackers',
			assignments: [{ attackerInstanceId: bear.instanceId, defenderPlayerId: state.players[1].playerId }]
		});
		// Asked once before blocks, and again after them.
		assert.equal(state.phase, 'declare_attackers');
		act(state, 0, { type: 'pass_priority' });
		act(state, 1, { type: 'declare_blockers', assignments: [] });
		assert.equal(state.phase, 'declare_blockers');
		assert.equal(state.priorityPlayerIndex, 0);
	});

	it('resolves your own spell without a second click, but stops an opponent who can respond', () => {
		const state = game('main1');
		const trick = give(state, 0, 'hand', TRICK);
		const life = state.players[0].life;
		act(state, 0, { type: 'cast_spell', instanceId: trick.instanceId });
		assert.equal(state.stack.length, 0);
		assert.equal(state.players[0].life, life + 3);

		const next = give(state, 0, 'hand', TRICK);
		hold(state, 1, give(state, 1, 'hand', TRICK));
		act(state, 0, { type: 'cast_spell', instanceId: next.instanceId });
		assert.equal(state.stack.length, 1);
		assert.equal(state.priorityPlayerIndex, 1);
	});

	it("stops for an opponent's trigger only when it's aimed at you", () => {
		const stops = (kind: StackItem['kind'], targetMe: boolean) => {
			const state = game('main1', 1);
			state.priorityPlayerIndex = 0;
			give(state, 0, 'hand', TRICK);
			const mine = give(state, 0, 'battlefield', BEAR);
			const item = {
				id: 's1', kind, title: 'Test', controllerId: state.players[1].playerId, card: BEAR,
				targets: targetMe ? [{ kind: 'permanent', id: mine.instanceId, label: '' }] : []
			} as unknown as StackItem;
			state.stack = [item];
			const p = state.players[0];
			p.autoPassEmptyStack = true;
			return !shouldAutoPassPriority(state, p, { canCastHeld: () => false, hasResponse: () => true, hasPotentialAttacker: () => false });
		};
		assert.equal(stops('triggered', false), false);
		assert.equal(stops('triggered', true), true);
		assert.equal(stops('spell', false), true);
		assert.equal(stops('activated', false), true);
	});

	it('Full Control stops at every step', () => {
		const state = game('upkeep');
		state.players[0].fullControl = true;
		runAutomatedPriorityAndBots(state);
		assert.equal(state.phase, 'upkeep');
	});

	it('respects a phase stop on your own turn', () => {
		const state = game('upkeep');
		state.players[0].stopPhases = ['draw'];
		runAutomatedPriorityAndBots(state);
		assert.equal(state.phase, 'draw');
	});

	it("an instant you aren't holding for never stops the game", () => {
		const state = game('main1', 1);
		const life = state.players[1].life;
		give(state, 0, 'hand', TRICK);
		act(state, 1, { type: 'cast_spell', instanceId: give(state, 1, 'hand', TRICK).instanceId });
		assert.equal(state.stack.length, 0);
		assert.equal(state.players[1].life, life + 3);
		act(state, 1, { type: 'end_turn' });
		assert.equal(state.activePlayerIndex, 0);
		assert.equal(state.phase, 'main1');
	});

	it('a held card stops you in every step it can be cast, until you let go', () => {
		const state = game('main1', 1);
		const trick = give(state, 0, 'hand', TRICK);
		hold(state, 0, trick);
		act(state, 1, { type: 'end_turn' });
		assert.equal(state.activePlayerIndex, 1);
		assert.equal(state.priorityPlayerIndex, 0);
		const first = state.phase;
		act(state, 0, { type: 'pass_priority' });
		assert.equal(state.priorityPlayerIndex, 0);
		assert.notEqual(state.phase, first);
		act(state, 0, { type: 'hold_card', instanceId: trick.instanceId, hold: false });
		assert.equal(state.players[0].heldCardIds, undefined);
		assert.equal(state.activePlayerIndex, 0);
		assert.equal(state.phase, 'main1');
	});

	it("a held card that can't be cast doesn't stop you", () => {
		const state = game('main1', 1);
		hold(state, 0, give(state, 0, 'hand', card('Dear Trick', 'Instant', { manaCost: '{5}', cmc: 5, oracleText: 'You gain 3 life.' })));
		act(state, 1, { type: 'end_turn' });
		assert.equal(state.activePlayerIndex, 0);
	});

	it("only cards in hand can be held, and opponents can't see which", () => {
		const state = game('main1');
		const bear = give(state, 0, 'battlefield', BEAR);
		assert.equal(applyGameAction(state, state.players[0].playerId, { type: 'hold_card', instanceId: bear.instanceId, hold: true }).ok, false);
		const trick = give(state, 0, 'hand', TRICK);
		hold(state, 0, trick);
		assert.deepEqual(sanitizeGameStateForViewer(state, state.players[0].playerId).players[0].heldCardIds, [trick.instanceId]);
		assert.equal(sanitizeGameStateForViewer(state, state.players[1].playerId).players[0].heldCardIds, undefined);
		assert.equal(sanitizeGameStateForViewer(state, null).players[0].heldCardIds, undefined);
	});

	it('"until my turn" passes over responses, still stops for blocks, and ends on your turn', () => {
		const state = game('main1', 1);
		hold(state, 0, give(state, 0, 'hand', TRICK));
		give(state, 0, 'battlefield', BEAR);
		const bear = give(state, 1, 'battlefield', BEAR);
		act(state, 0, { type: 'set_yield', until: 'my_turn' });
		act(state, 1, { type: 'cast_spell', instanceId: give(state, 1, 'hand', TRICK).instanceId });
		assert.equal(state.stack.length, 0);

		act(state, 1, { type: 'pass_priority' });
		act(state, 1, {
			type: 'declare_attackers',
			assignments: [{ attackerInstanceId: bear.instanceId, defenderPlayerId: state.players[0].playerId }]
		});
		assert.equal(state.phase, 'declare_blockers');
		assert.equal(state.priorityPlayerIndex, 0);
		act(state, 0, { type: 'declare_blockers', assignments: [] });
		act(state, 1, { type: 'end_turn' });
		assert.equal(state.activePlayerIndex, 0);
		// The held card counts again as soon as the turn is yours.
		assert.equal(state.phase, 'upkeep');
		assert.equal(state.players[0].priorityYield, undefined);
	});

	it('ending the turn keeps going after an opponent stops it', () => {
		const state = game('main1');
		give(state, 0, 'battlefield', BEAR);
		state.players[1].stopPhases = ['begin_combat'];
		act(state, 0, { type: 'end_turn' });
		assert.equal(state.phase, 'begin_combat');
		assert.equal(state.priorityPlayerIndex, 1);
		act(state, 1, { type: 'pass_priority' });
		assert.equal(state.activePlayerIndex, 1);
	});
});
