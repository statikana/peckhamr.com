import type { ChoiceRequest, GameState, PromptPurpose } from '../types.ts';

type ChooseObjects = Extract<ChoiceRequest, { kind: 'chooseObjects' }>;

/** Ids of everything a player can see and click on the table itself. */
export function clickableIds(gs: GameState, viewerId: string): Set<string> {
	const ids = new Set<string>();
	for (const p of gs.players) {
		ids.add(p.playerId);
		for (const c of p.battlefield) ids.add(c.instanceId);
		if (p.playerId === viewerId) for (const c of p.hand) ids.add(c.instanceId);
	}
	for (const s of gs.stack) ids.add(s.id);
	return ids;
}

/** Candidates for a pick made directly on the table, or null if it needs the larger panel. */
export function boardPickCandidates(gs: GameState, viewerId: string, choice: ChoiceRequest): string[] | null {
	if (choice.kind !== 'chooseObjects') return null;
	const c: ChooseObjects = choice;
	let ids = c.candidates;
	if (ids.length === 0 && c.zone === 'hand') {
		ids = gs.players.find((p) => p.playerId === viewerId)?.hand.map((h) => h.instanceId) ?? [];
	}
	if (ids.length === 0) return null;
	const visible = clickableIds(gs, viewerId);
	return ids.every((id) => visible.has(id)) ? ids : null;
}

/** Prompts small enough to sit beside the main button. */
export function fitsInDock(choice: ChoiceRequest, purpose: PromptPurpose): boolean {
	if (purpose === 'mulligan' || purpose === 'guided_resolution') return false;
	if (choice.kind === 'yesNo') return true;
	if (choice.kind === 'chooseMode') {
		return !choice.allowRepeat && choice.min === 1 && choice.max === 1 && choice.modes.length <= 6;
	}
	if (choice.kind === 'chooseReplacement') return choice.options.length <= 6;
	return choice.kind === 'chooseNumber';
}
