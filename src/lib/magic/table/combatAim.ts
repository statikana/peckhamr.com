import type { CombatDraftState } from '../ui/combatController.ts';

export type AttackAim =
	| { kind: 'player'; playerId: string }
	| { kind: 'planeswalker'; playerId: string; id: string }
	| { kind: 'battle'; playerId: string; id: string };

/** Adds one attacker, or changes who it attacks, without touching the others. */
export function aimAttacker(draft: CombatDraftState, attackerId: string, aim: AttackAim): CombatDraftState {
	const walkers = { ...draft.draftAttackerWalkers };
	const battles = { ...draft.draftAttackerBattles };
	delete walkers[attackerId];
	delete battles[attackerId];
	if (aim.kind === 'planeswalker') walkers[attackerId] = aim.id;
	if (aim.kind === 'battle') battles[attackerId] = aim.id;
	return {
		...draft,
		draftAttackers: { ...draft.draftAttackers, [attackerId]: aim.playerId },
		draftAttackerWalkers: walkers,
		draftAttackerBattles: battles
	};
}

export function removeAttacker(draft: CombatDraftState, attackerId: string): CombatDraftState {
	const attackers = { ...draft.draftAttackers };
	const walkers = { ...draft.draftAttackerWalkers };
	const battles = { ...draft.draftAttackerBattles };
	delete attackers[attackerId];
	delete walkers[attackerId];
	delete battles[attackerId];
	return { ...draft, draftAttackers: attackers, draftAttackerWalkers: walkers, draftAttackerBattles: battles };
}

export function assignBlocker(draft: CombatDraftState, blockerId: string, attackerId: string): CombatDraftState {
	return {
		...draft,
		draftBlockers: { ...draft.draftBlockers, [blockerId]: attackerId },
		selectedBlockerId: null
	};
}
