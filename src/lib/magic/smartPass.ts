import type { GameState, PlayerGameState, StackItem } from './types.ts';

/** Identifies a turn for `PriorityYield`; changes whenever a new turn starts. */
export function priorityTurnKey(state: Pick<GameState, 'turnSerial' | 'turnNumber' | 'activePlayerIndex'>): string {
	return `${state.turnSerial ?? state.turnNumber}:${state.activePlayerIndex}`;
}

export function isYieldActive(state: GameState, player: PlayerGameState): boolean {
	const y = player.priorityYield;
	if (!y) return false;
	if (priorityTurnKey(state) === y.turnKey) return true;
	return y.until === 'my_turn' && state.players[state.activePlayerIndex]?.playerId !== player.playerId;
}

export function clearExpiredYield(state: GameState, player: PlayerGameState): void {
	if (player.priorityYield && !isYieldActive(state, player)) delete player.priorityYield;
}

export function mustDeclareBlockers(state: GameState, playerId: string): boolean {
	return (
		state.phase === 'declare_blockers' &&
		state.combat.attackers.some((a) => a.defenderPlayerId === playerId) &&
		!(state.combat.declaredBlockersPlayerIds || []).includes(playerId)
	);
}

export interface SmartPassProbes {
	/** A card the player is holding for can be cast right now. */
	canCastHeld: () => boolean;
	/** Has another legal instant-speed play right now; cards in hand they aren't holding for don't count. */
	hasResponse: () => boolean;
	hasPotentialAttacker: () => boolean;
}

/**
 * Triggers happen constantly in a four-player game, so only those aimed at the player are worth a
 * stop. Spells and activated abilities always are.
 */
function concerns(state: GameState, player: PlayerGameState, item: StackItem): boolean {
	if (item.kind !== 'triggered') return true;
	return item.targets.some(
		(t) =>
			t.id === player.playerId ||
			player.battlefield.some((c) => c.instanceId === t.id) ||
			player.graveyard.some((c) => c.instanceId === t.id) ||
			state.stack.some((s) => s.id === t.id && s.controllerId === player.playerId)
	);
}

/**
 * Whether the human holding priority should pass automatically. They stop only for a real decision:
 *
 * - blocks to declare
 * - an opponent's spell or activated ability they can respond to, or a trigger aimed at them
 * - their own main phases, and attackers if something can attack
 * - after blocks in a combat they're part of, if they have something to cast or activate
 * - any phase stop they set
 * - any time a card they're holding for can be cast
 *
 * Other instants in hand never stop the game. Their own spells pass straight away, as in MTG Arena.
 * Full Control turns all of this off.
 */
export function shouldAutoPassPriority(
	state: GameState,
	player: PlayerGameState,
	probes: SmartPassProbes
): boolean {
	if (player.fullControl || !player.autoPassEmptyStack) return false;
	if (mustDeclareBlockers(state, player.playerId)) return false;

	const yielding = isYieldActive(state, player) ? player.priorityYield!.until : null;
	const isMyTurn = state.players[state.activePlayerIndex]?.playerId === player.playerId;
	if (yielding === 'my_turn') return true;

	const top = state.stack[state.stack.length - 1];
	if (top && probes.canCastHeld()) return false;
	if (top) return top.controllerId === player.playerId || !concerns(state, player, top) || !probes.hasResponse();

	if (player.stopPhases?.includes(state.phase)) return false;
	if (yielding === 'turn_end') return true;
	if (probes.canCastHeld()) return false;

	if (
		state.phase === 'declare_blockers' &&
		state.combat.attackers.length > 0 &&
		(isMyTurn || state.combat.attackers.some((a) => a.defenderPlayerId === player.playerId)) &&
		probes.hasResponse()
	) {
		return false;
	}
	if (!isMyTurn) return true;

	switch (state.phase) {
		case 'main1':
		case 'main2':
			return false;
		case 'declare_attackers':
			return state.combat.active || !probes.hasPotentialAttacker();
		default:
			return true;
	}
}
