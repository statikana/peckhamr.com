import { mustDeclareBlockers } from '../smartPass.ts';
import type { GameState } from '../types.ts';

export interface FocusInput {
	gameState: GameState;
	viewerId: string;
	/** Opponent the player clicked to keep in view. */
	pinnedId: string | null;
	/** Opponent shown right now. */
	currentId: string | null;
	/** The player is mid-drag, targeting or choosing attackers: don't move the board under them. */
	busy: boolean;
}

/** Which opponent's board is shown large. */
export function chooseFocusedOpponent(input: FocusInput): string | null {
	const { gameState: gs, viewerId, pinnedId, currentId, busy } = input;
	const all = gs.players.filter((p) => p.playerId !== viewerId);
	const living = all.filter((p) => !p.lost);
	const pool = living.length > 0 ? living : all;
	const ok = (id: string | null | undefined): id is string => Boolean(id && pool.some((p) => p.playerId === id));
	const activeId = gs.players[gs.activePlayerIndex]?.playerId;

	// You can't block what you can't see, so this wins over a pin.
	if (mustDeclareBlockers(gs, viewerId) && ok(activeId)) return activeId;
	if (busy && ok(currentId)) return currentId;
	if (ok(pinnedId)) return pinnedId;
	const top = gs.stack[gs.stack.length - 1];
	if (ok(top?.controllerId)) return top.controllerId;
	if (ok(activeId)) return activeId;
	if (ok(currentId)) return currentId;
	return seatOrder(gs, viewerId).find((id) => ok(id)) ?? null;
}

/** Opponents in turn order, starting after the viewer. */
export function seatOrder(gs: Pick<GameState, 'players'>, viewerId: string): string[] {
	const start = gs.players.findIndex((p) => p.playerId === viewerId);
	const n = gs.players.length;
	const out: string[] = [];
	for (let i = 1; i <= n; i++) {
		const p = gs.players[(Math.max(0, start) + i) % n];
		if (p && p.playerId !== viewerId) out.push(p.playerId);
	}
	return out;
}
