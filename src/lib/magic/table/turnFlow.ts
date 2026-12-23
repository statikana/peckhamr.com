import { isYieldActive } from '../smartPass.ts';
import type { GamePhase, GameState, PlayerGameState } from '../types.ts';
import type { TurnControlView } from '../ui/combatController.ts';
import { personName } from './text.ts';

export type PrimaryKind = 'confirm' | 'advance' | 'end_turn' | 'attack' | 'block' | 'resolve' | 'wait';

export interface TurnButton {
	kind: PrimaryKind;
	label: string;
	/** One short line above the button. */
	hint: string;
	enabled: boolean;
}

export interface TurnActions {
	primary: TurnButton;
	/** Skip everything left this turn. */
	canEndTurn: boolean;
	/** Offer "Skip to my turn". */
	canYield: boolean;
	/** A "pass until" request is running and can be stopped. */
	yielding: 'turn_end' | 'my_turn' | null;
	/** Changes when the button starts meaning something else, so a repeated key press can be ignored. */
	armKey: string;
}

export interface TurnFlowInput {
	gameState: GameState;
	viewer: PlayerGameState | undefined;
	turn: TurnControlView;
	draftAttackerCount: number;
	draftBlockerCount: number;
	/** Something could attack this turn (used in main phase 1). */
	mayAttack: boolean;
	waitingOnName: string | null;
}

export function deriveTurnActions(input: TurnFlowInput): TurnActions {
	const { gameState: gs, viewer, turn, draftAttackerCount, draftBlockerCount, mayAttack } = input;
	const active = gs.players[gs.activePlayerIndex];
	const priority = gs.players[gs.priorityPlayerIndex];
	const isMyTurn = Boolean(viewer && active?.playerId === viewer.playerId);
	const hasPriority = Boolean(viewer && priority?.playerId === viewer.playerId);
	const yielding = viewer && isYieldActive(gs, viewer) ? viewer.priorityYield!.until : null;
	const enabled = turn.canAdvanceOrPass;

	let primary: TurnButton;
	const top = gs.stack[gs.stack.length - 1];
	if (!viewer || viewer.lost || gs.status !== 'active') {
		primary = { kind: 'wait', label: viewer?.lost ? 'Watching' : 'Waiting', hint: '', enabled: false };
	} else if (!hasPriority) {
		const name = input.waitingOnName ?? personName(priority?.username ?? 'opponent');
		primary = {
			kind: 'wait',
			label: 'Waiting',
			hint: isMyTurn ? `${name} may respond` : `${personName(active?.username ?? name)}'s turn`,
			enabled: false
		};
	} else if (top) {
		const mine = top.controllerId === viewer.playerId;
		primary = {
			kind: 'resolve',
			label: mine ? 'Resolve' : 'Let it happen',
			hint: mine ? `${top.title} is waiting to resolve` : `Respond to ${top.title}?`,
			enabled
		};
	} else if (turn.isConfirmingAttackers) {
		primary = {
			kind: 'attack',
			label: draftAttackerCount > 0 ? `Attack with ${draftAttackerCount}` : enabled ? 'No attack' : 'Must attack',
			hint: draftAttackerCount > 0 ? 'Drag a creature to change who it attacks' : 'Click or drag creatures to attack',
			enabled
		};
	} else if (turn.isConfirmingBlockers) {
		primary = {
			kind: 'block',
			label: draftBlockerCount > 0 ? `Block with ${draftBlockerCount}` : 'No blocks',
			hint: 'Drag a creature onto the attacker it should block',
			enabled
		};
	} else if (isMyTurn && gs.phase === 'main1' && mayAttack) {
		primary = { kind: 'advance', label: 'To combat', hint: 'Your main phase', enabled };
	} else if (isMyTurn && (gs.phase === 'main1' || gs.phase === 'main2')) {
		primary = {
			kind: 'end_turn',
			label: 'End turn',
			hint: gs.phase === 'main1' ? 'Nothing can attack' : 'Second main phase',
			enabled: enabled && turn.canPassToEndOfTurn
		};
	} else {
		const inCombat = gs.phase === 'declare_blockers';
		primary = {
			kind: 'advance',
			label: inCombat ? 'Deal damage' : isMyTurn ? 'Next' : 'Pass',
			hint: inCombat ? 'Last chance before damage' : stepName(gs.phase),
			enabled
		};
	}

	return {
		primary,
		canEndTurn: isMyTurn && turn.canPassToEndOfTurn && primary.kind !== 'end_turn' && draftAttackerCount === 0,
		canYield: Boolean(viewer && !viewer.lost && gs.status === 'active' && !isMyTurn && !viewer.fullControl && !yielding && !turn.isConfirmingBlockers),
		yielding,
		armKey: `${primary.kind}:${gs.phase}:${gs.turnNumber}:${gs.activePlayerIndex}:${top?.id ?? ''}`
	};
}

const STEP_NAMES: Partial<Record<GamePhase, string>> = {
	upkeep: 'Upkeep',
	draw: 'Draw step',
	main1: 'First main phase',
	begin_combat: 'Beginning of combat',
	declare_attackers: 'Attackers',
	declare_blockers: 'Blockers',
	first_strike_damage: 'First strike damage',
	combat_damage: 'Combat damage',
	end_combat: 'End of combat',
	main2: 'Second main phase',
	end_step: 'End step',
	cleanup: 'Cleanup',
	untap: 'Untap'
};

export function stepName(phase: GamePhase): string {
	return STEP_NAMES[phase] ?? phase;
}

/** The turn track: one tick per stop a player might care about. */
export const TURN_TRACK: ReadonlyArray<{ label: string; phases: GamePhase[]; stop: GamePhase }> = [
	{ label: 'Upkeep', phases: ['untap', 'upkeep'], stop: 'upkeep' },
	{ label: 'Draw', phases: ['draw'], stop: 'draw' },
	{ label: 'Main', phases: ['main1'], stop: 'main1' },
	{ label: 'Attack', phases: ['begin_combat', 'declare_attackers'], stop: 'begin_combat' },
	{ label: 'Block', phases: ['declare_blockers'], stop: 'declare_blockers' },
	{ label: 'Damage', phases: ['first_strike_damage', 'combat_damage', 'end_combat'], stop: 'combat_damage' },
	{ label: 'Main 2', phases: ['main2'], stop: 'main2' },
	{ label: 'End', phases: ['end_step', 'cleanup'], stop: 'end_step' }
];
