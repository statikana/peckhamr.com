import type { GameState } from '../types.ts';
import type { CombatDraftState } from '../ui/combatController.ts';

export type ArrowKind = 'attack' | 'block' | 'target' | 'link';

export interface ArrowSpec {
	id: string;
	from: string;
	/** `null` follows the pointer. */
	to: string | null;
	kind: ArrowKind;
}

export interface ArrowInput {
	gameState: GameState;
	draft: CombatDraftState;
	/** A card aiming at things: a spell choosing targets, or a creature being dragged in combat. */
	aiming: { from: string; chosen: string[]; followPointer: boolean; kind: ArrowKind } | null;
	hoveredId: string | null;
}

/** Every arrow the table should show, by game id. Positions are looked up separately. */
export function describeArrows({ gameState: gs, draft, aiming, hoveredId }: ArrowInput): ArrowSpec[] {
	// Keyed by id: a just-confirmed attack or block is briefly both drafted and declared.
	const out = new Map<string, ArrowSpec>();
	const add = (from: string, to: string | null, kind: ArrowKind) => {
		const id = `${kind}:${from}:${to ?? 'pointer'}`;
		out.set(id, { id, from, to, kind });
	};

	if (gs.combat.active) {
		for (const a of gs.combat.attackers) {
			const battle = a.defenderBattleId && a.defenderBattleId !== 'removed' ? a.defenderBattleId : null;
			// A blocked attacker's arrow is replaced by its blockers' arrows.
			if (a.blockerInstanceIds.length === 0) {
				add(a.attackerInstanceId, battle || a.defenderPlaneswalkerId || a.defenderPlayerId, 'attack');
			}
			for (const b of a.blockerInstanceIds) add(b, a.attackerInstanceId, 'block');
		}
	}
	for (const [atk, def] of Object.entries(draft.draftAttackers)) {
		add(atk, draft.draftAttackerBattles[atk] || draft.draftAttackerWalkers[atk] || def, 'attack');
	}
	for (const [blk, atk] of Object.entries(draft.draftBlockers)) add(blk, atk, 'block');
	for (const item of gs.stack) for (const t of item.targets) add(item.id, t.id, 'target');

	if (hoveredId) {
		for (const p of gs.players) {
			for (const c of p.battlefield) {
				if (c.attachedToId && !c.phasedOut && (c.instanceId === hoveredId || c.attachedToId === hoveredId)) {
					const attachedToPlayer = gs.players.some((pl) => pl.playerId === c.attachedToId);
					if (attachedToPlayer) add(c.instanceId, c.attachedToId, 'link');
				}
			}
		}
	}
	if (aiming) {
		for (const id of aiming.chosen) add(aiming.from, id, aiming.kind);
		if (aiming.followPointer) add(aiming.from, null, aiming.kind);
	}
	return [...out.values()];
}

/** A gentle arc from one point to another. */
export function arrowPath(x1: number, y1: number, x2: number, y2: number): string {
	const dx = x2 - x1;
	const dy = y2 - y1;
	const bend = Math.min(60, Math.hypot(dx, dy) * 0.16) * (dx >= 0 ? 1 : -1);
	const len = Math.hypot(dx, dy) || 1;
	const mx = (x1 + x2) / 2 + (dy / len) * bend;
	const my = (y1 + y2) / 2 - (dx / len) * bend;
	return `M${x1.toFixed(1)} ${y1.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}
