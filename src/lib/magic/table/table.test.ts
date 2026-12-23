import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { GameState, PlayerGameState } from '../types.ts';
import type { PermanentView } from '../ui/boardViewModel.ts';
import { createEmptyCombatDraft, type TurnControlView } from '../ui/combatController.ts';
import { arrowPath, describeArrows } from './arrows.ts';
import { boardPickCandidates, fitsInDock } from './boardPrompt.ts';
import { aimAttacker, assignBlocker, removeAttacker } from './combatAim.ts';
import { chooseFocusedOpponent, seatOrder } from './focus.ts';
import { CARD_RATIO, arrangeBoard, fanHand, fitCards } from './layout.ts';
import { plain, shortName } from './text.ts';
import { deriveTurnActions, type TurnFlowInput } from './turnFlow.ts';

function player(id: string, over: Partial<PlayerGameState> = {}): PlayerGameState {
	return { playerId: id, username: id, lost: false, battlefield: [], hand: [], stopPhases: [], fullControl: false, ...over } as unknown as PlayerGameState;
}
function game(over: Record<string, unknown> = {}): GameState {
	return {
		players: [player('me'), player('a'), player('b'), player('c')],
		activePlayerIndex: 0,
		priorityPlayerIndex: 0,
		status: 'active',
		phase: 'main1',
		turnNumber: 3,
		stack: [],
		pendingPrompts: [],
		combat: { active: false, attackers: [] },
		...over
	} as unknown as GameState;
}
const obj = (id: string, controllerId: string) => ({ id, controllerId, title: `Spell ${id}`, targets: [] });

describe('main button', () => {
	const turn = (over: Partial<TurnControlView> = {}) =>
		({ canAdvanceOrPass: true, canPassToEndOfTurn: true, isConfirmingAttackers: false, isConfirmingBlockers: false, ...over }) as TurnControlView;
	const act = (gs: GameState, over: Partial<TurnFlowInput> = {}) =>
		deriveTurnActions({ gameState: gs, viewer: gs.players[0], turn: turn(), draftAttackerCount: 0, draftBlockerCount: 0, mayAttack: false, waitingOnName: null, ...over });

	it('leads to combat only when something can attack', () => {
		assert.equal(act(game(), { mayAttack: true }).primary.label, 'To combat');
		assert.equal(act(game()).primary.label, 'End turn');
	});
	it("offers End turn beside the main button, never twice", () => {
		assert.equal(act(game(), { mayAttack: true }).canEndTurn, true);
		assert.equal(act(game()).canEndTurn, false);
	});
	it('counts attackers and blockers', () => {
		const attack = act(game({ phase: 'declare_attackers' }), { turn: turn({ isConfirmingAttackers: true }), draftAttackerCount: 2 });
		assert.equal(attack.primary.label, 'Attack with 2');
		assert.equal(attack.canEndTurn, false, 'ending the turn would drop the chosen attackers');
		const block = act(game({ phase: 'declare_blockers', activePlayerIndex: 1 }), { turn: turn({ isConfirmingBlockers: true }) });
		assert.equal(block.primary.label, 'No blocks');
	});
	it('says when it cannot skip a forced attack', () => {
		const a = act(game({ phase: 'declare_attackers' }), { turn: turn({ isConfirmingAttackers: true, canAdvanceOrPass: false }) });
		assert.equal(a.primary.label, 'Must attack');
		assert.equal(a.primary.enabled, false);
	});
	it('names what it lets resolve', () => {
		assert.equal(act(game({ stack: [obj('x', 'a')] })).primary.hint, 'Respond to Spell x?');
		assert.equal(act(game({ stack: [obj('x', 'me')] })).primary.label, 'Resolve');
	});
	it('waits, and offers to skip, on other turns', () => {
		const a = act(game({ activePlayerIndex: 1, priorityPlayerIndex: 1 }));
		assert.equal(a.primary.enabled, false);
		assert.equal(a.canYield, true);
	});
	it('re-arms when the button changes meaning', () => {
		const before = act(game(), { mayAttack: true }).armKey;
		assert.notEqual(before, act(game({ phase: 'declare_attackers' }), { turn: turn({ isConfirmingAttackers: true }) }).armKey);
		assert.equal(before, act(game(), { mayAttack: true }).armKey);
	});
});

describe('focused opponent', () => {
	const pick = (gs: GameState, over: Record<string, unknown> = {}) =>
		chooseFocusedOpponent({ gameState: gs, viewerId: 'me', pinnedId: null, currentId: null, busy: false, ...over });

	it('follows the player acting, and stays put on your own turn', () => {
		assert.equal(pick(game({ activePlayerIndex: 2 })), 'b');
		assert.equal(pick(game(), { currentId: 'c' }), 'c');
		assert.equal(pick(game()), 'a');
	});
	it('shows whoever has a spell waiting', () => assert.equal(pick(game({ activePlayerIndex: 1, stack: [obj('x', 'c')] })), 'c'));
	it('keeps a pinned board, and never moves mid-drag', () => {
		assert.equal(pick(game({ activePlayerIndex: 2 }), { pinnedId: 'c' }), 'c');
		assert.equal(pick(game({ activePlayerIndex: 2 }), { currentId: 'a', busy: true }), 'a');
	});
	it('moves off players who are out', () => {
		const gs = game();
		gs.players[1].lost = true;
		assert.equal(pick(gs, { pinnedId: 'a', currentId: 'a' }), 'b');
	});
	it('seats opponents in turn order after you', () => assert.deepEqual(seatOrder(game(), 'b'), ['c', 'me', 'a']));
});

describe('layout', () => {
	it('always fits the box, shrinking and then overlapping', () => {
		for (const count of [1, 5, 12, 30, 60]) {
			const f = fitCards({ count, width: 900, height: 160, gap: 9, max: 132, min: 54, maxRows: 1 });
			assert.ok(f.size <= 132 && f.size * CARD_RATIO <= 161, `${count}: height`);
			const used = count * f.size + 9 * (count - 1) - f.overlap * (count - 1);
			if (count <= 60 && f.overlap < Math.floor(f.size * 0.8)) assert.ok(used <= 901, `${count}: ${used}`);
		}
	});
	it('uses a second row only when that makes cards bigger', () => {
		assert.equal(fitCards({ count: 3, width: 900, height: 300, gap: 8, max: 130, min: 40 }).rows, 1);
		assert.equal(fitCards({ count: 14, width: 600, height: 300, gap: 8, max: 130, min: 40 }).rows, 2);
	});
	const view = (id: string, name: string, over: Record<string, unknown> = {}) =>
		({
			instanceId: id, perm: { tapped: false }, displayCard: { name }, types: ['Land'], isCreature: false, isPlaneswalker: false,
			isBattle: false, attachments: [], countersList: [], host: null, linkedExileCount: 0, ...over
		}) as unknown as PermanentView;
	it('stacks matching lands but keeps tapped and chosen ones apart', () => {
		const views = [view('1', 'Forest'), view('2', 'Forest'), view('3', 'Forest', { perm: { tapped: true } }), view('4', 'Island')];
		assert.deepEqual(arrangeBoard(views).lands.map((g) => g.views.length), [2, 1, 1]);
		assert.deepEqual(arrangeBoard(views, new Set(['2'])).lands.map((g) => g.views.length), [1, 1, 1, 1]);
	});
	it('stacks creatures only in big groups', () => {
		const tokens = (n: number) => Array.from({ length: n }, (_, i) => view(`${i}`, 'Goblin', { isCreature: true, types: ['Creature'], power: 1, toughness: 1 }));
		assert.equal(arrangeBoard(tokens(4)).front.length, 4);
		assert.equal(arrangeBoard(tokens(8)).front.length, 1);
	});
	it('draws attachments with their host', () => {
		const views = [view('1', 'Forest'), view('2', 'Aura', { host: { instanceId: '1' }, types: ['Enchantment'] })];
		assert.equal(arrangeBoard(views).support.length, 0);
	});
	it('keeps the hand inside its width', () => {
		for (const n of [1, 7, 15]) {
			const xs = fanHand(n, 500, 100).map((s) => s.x);
			assert.ok(Math.max(...xs.map(Math.abs)) + 50 <= 250.001);
		}
	});
});

describe('combat aiming', () => {
	it('re-aims one attacker without disturbing the others', () => {
		let d = aimAttacker(createEmptyCombatDraft(), 'x', { kind: 'player', playerId: 'a' });
		d = aimAttacker(d, 'y', { kind: 'planeswalker', playerId: 'b', id: 'pw' });
		d = aimAttacker(d, 'y', { kind: 'player', playerId: 'c' });
		assert.deepEqual(d.draftAttackers, { x: 'a', y: 'c' });
		assert.deepEqual(d.draftAttackerWalkers, {});
		assert.deepEqual(removeAttacker(d, 'x').draftAttackers, { y: 'c' });
	});
	it('drops the selection once a blocker is assigned', () => {
		const d = assignBlocker({ ...createEmptyCombatDraft(), selectedBlockerId: 'b1' }, 'b1', 'atk');
		assert.deepEqual([d.draftBlockers, d.selectedBlockerId], [{ b1: 'atk' }, null]);
	});
});

describe('arrows', () => {
	it('swaps an attack arrow for its blockers', () => {
		const gs = game({ combat: { active: true, attackers: [{ attackerInstanceId: 'x', defenderPlayerId: 'me', blockerInstanceIds: ['b1', 'b2'] }] } });
		const kinds = describeArrows({ gameState: gs, draft: createEmptyCombatDraft(), aiming: null, hoveredId: null }).map((a) => `${a.kind}:${a.from}>${a.to}`);
		assert.deepEqual(kinds, ['block:b1>x', 'block:b2>x']);
	});
	it('shows a just-confirmed attack once', () => {
		const gs = game({ combat: { active: true, attackers: [{ attackerInstanceId: 'x', defenderPlayerId: 'a', blockerInstanceIds: [] }] } });
		const draft = aimAttacker(createEmptyCombatDraft(), 'x', { kind: 'player', playerId: 'a' });
		assert.equal(describeArrows({ gameState: gs, draft, aiming: null, hoveredId: null }).length, 1);
	});
	it('follows the pointer while aiming', () => {
		const out = describeArrows({ gameState: game(), draft: createEmptyCombatDraft(), aiming: { from: 's', chosen: ['t1'], followPointer: true, kind: 'target' }, hoveredId: null });
		assert.deepEqual(out.map((a) => a.to), ['t1', null]);
	});
	it('makes a valid path even for a zero-length arrow', () => assert.ok(!arrowPath(5, 5, 5, 5).includes('NaN')));
});

describe('prompts', () => {
	const objects = (candidates: string[], zone = 'battlefield') => ({ kind: 'chooseObjects', candidates, min: 1, max: 1, zone, reason: '' }) as never;
	const gs = () => {
		const g = game();
		g.players[0].hand = [{ instanceId: 'h1' }] as never;
		g.players[1].battlefield = [{ instanceId: 'p1' }] as never;
		return g;
	};
	it('picks on the table only when every candidate is there', () => {
		assert.deepEqual(boardPickCandidates(gs(), 'me', objects(['p1', 'h1', 'a'])), ['p1', 'h1', 'a']);
		assert.equal(boardPickCandidates(gs(), 'me', objects(['p1', 'gone'])), null);
		assert.deepEqual(boardPickCandidates(gs(), 'me', objects([], 'hand')), ['h1']);
	});
	it('keeps big or special choices out of the dock', () => {
		assert.equal(fitsInDock({ kind: 'yesNo', question: '' }, 'generic'), true);
		assert.equal(fitsInDock({ kind: 'yesNo', question: '' }, 'guided_resolution'), false);
		assert.equal(fitsInDock({ kind: 'chooseMode', modes: ['a', 'b', 'c'], min: 1, max: 2 }, 'generic'), false);
	});
});

describe('text', () => {
	it('drops rule numbers and prefixes', () => {
		assert.equal(plain('Strict Rules Violation: Not your turn (CR 117.1a).'), 'Not your turn.');
		assert.equal(plain('Draw a card — then discard'), 'Draw a card: then discard');
		assert.equal(plain('May Chandra (AI Bot) pay Pay {1}?'), 'May Chandra pay {1}?');
		assert.equal(plain(undefined), '');
	});
	it('shortens names', () => assert.equal(shortName('Krenko, Mob Boss'), 'Krenko'));
});
