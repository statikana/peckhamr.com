import type { PermanentView, PlayerStatusView } from '../ui/boardViewModel.ts';
import { plain, shortName } from './text.ts';

/** Keywords worth a label on a creature's tile. */
export const SHOWN_KEYWORDS = new Set([
	'flying', 'trample', 'deathtouch', 'lifelink', 'vigilance', 'haste', 'reach', 'menace', 'first strike',
	'double strike', 'hexproof', 'indestructible', 'ward', 'defender', 'shroud', 'protection', 'infect', 'toxic'
]);

export type Tone = 'good' | 'bad' | 'info' | 'gold';

export interface StatusChip {
	id: string;
	label: string;
	detail: string;
	tone: Tone;
}

const list = (names: readonly string[]) => names.join(', ');

/** Everything unusual about a permanent, most important first. */
export function permanentStatuses(v: PermanentView): StatusChip[] {
	const out: StatusChip[] = [];
	const add = (id: string, label: string, detail: string, tone: Tone = 'info') => out.push({ id, label, detail, tone });
	const p = v.perm;

	if (p.phasedOut) add('phased', 'Phased out', 'Treated as if it does not exist until it phases in.');
	if (v.mustAttackThisTurn) add('must-attack', 'Must attack', 'Attacks this turn if able.', 'bad');
	if (v.mustBlockThisTurn) add('must-block', 'Must block', 'Blocks this turn if able.', 'bad');
	if (v.mustBeBlockedThisTurn) add('lure', 'Must be blocked', 'Must be blocked this turn if able.', 'bad');
	if (v.isGoaded) {
		const by = v.goadedByNames.length ? ` by ${list(v.goadedByNames)}` : '';
		add('goaded', 'Goaded', `Goaded${by}: attacks each combat, and someone else if able.`, 'bad');
	}
	if (v.isFrozen) {
		const by = v.frozenBySourceNames.length ? ` because of ${list(v.frozenBySourceNames)}` : '';
		add('frozen', 'Frozen', `Doesn't untap next time${by}.`, 'bad');
	}
	if (v.isSuspected) add('suspected', 'Suspected', "Has menace and can't block.", 'bad');
	if (v.cantBlockAttackerCount > 0) {
		add('cant-block', "Can't block some", `Can't block ${list(v.cantBlockAttackerNames) || 'certain attackers'} this turn.`, 'bad');
	}
	if (v.assignsNoCombatDamageThisTurn) add('no-damage', 'No combat damage', 'Deals no combat damage this turn.', 'bad');
	if (v.hasLostAllAbilities) add('blank', 'No abilities', 'Has lost all its abilities.', 'bad');
	if (v.regenerationShields > 0) {
		add('regen', v.regenerationShields > 1 ? `Regenerates ×${v.regenerationShields}` : 'Regenerates', 'Survives the next time it would be destroyed.', 'good');
	}
	if (v.classLevel !== null) add('class', `Level ${v.classLevel}`, `Class level ${v.classLevel}.`, 'gold');
	if (v.caseSolved !== null) add('case', v.caseSolved ? 'Solved' : 'Unsolved', v.caseSolved ? 'This case is solved.' : 'This case is not solved yet.', 'gold');
	if (v.roomDoors.length >= 2) {
		const open = v.roomDoors.filter((d) => d.unlocked).length;
		add('rooms', `${open}/${v.roomDoors.length} open`, v.roomDoors.map((d) => `${d.name}: ${d.unlocked ? 'unlocked' : 'locked'}`).join('. '), 'gold');
	}
	if (v.isPrepared) add('prepared', 'Prepared', 'Its preparation spell can be cast.', 'gold');
	if (v.isRingBearer) add('ring', 'Ring-bearer', 'Carries the Ring.', 'gold');
	if (v.chosenDescriptor) add('chosen', v.chosenDescriptor, `Chosen: ${v.chosenDescriptor}.`, 'gold');
	if (v.isBattle && v.protectorName) add('protector', `Guarded by ${v.protectorName}`, `${v.protectorName} protects this battle.`);
	if (v.linkedExileCount > 0) {
		add('exiled', `Holds ${v.linkedExileCount}`, `Exiled with it: ${list(v.linkedExileLabels) || v.linkedExileCount}.`);
	}
	if (v.pairedPartnerName) add('paired', 'Paired', `Paired with ${v.pairedPartnerName}.`, 'good');
	if (v.hauntedByNames.length) add('haunted', 'Haunted', `Haunted by ${list(v.hauntedByNames)}.`);
	if (v.assimilatedBySourceName) add('assimilated', 'Assimilated', `Assimilated by ${v.assimilatedBySourceName}.`);
	if (v.mergedComponentNames.length > 1) add('merged', `Mutated ×${v.mergedComponentNames.length}`, v.mergedComponentNames.join(', '));
	if (v.meldedComponentNames.length) add('melded', 'Melded', v.meldedComponentNames.join(' and '));
	if (v.isStolen) add('stolen', 'Borrowed', v.ownerName ? `Owned by ${v.ownerName}.` : 'Owned by another player.');
	if (v.isFlagbearer) add('flag', 'Flagbearer', 'Opponents must target it if they can.');
	if (v.isSaddled) add('saddled', 'Saddled', 'Saddled this turn.', 'good');
	if (v.isMonstrous) add('monstrous', 'Monstrous', 'Is monstrous.', 'good');
	if (v.isRenowned) add('renowned', 'Renowned', 'Is renowned.', 'good');
	if (v.isHarnessed) add('harnessed', 'Harnessed', 'Its harnessed ability is active.', 'good');
	if (v.hasEnduringStory) add('storied', 'Storied', 'Has an enduring story.', 'good');
	if (v.isPrototyped) add('prototype', 'Prototype', 'Was cast as a prototype.');
	if (v.isFlipped) add('flipped', 'Flipped', 'Is flipped.');
	return out;
}

/** Everything unusual about a player, most important first. */
export function playerStatuses(s: PlayerStatusView): StatusChip[] {
	const out: StatusChip[] = [];
	const add = (id: string, label: string, detail: string, tone: Tone = 'info') => out.push({ id, label, detail: plain(detail), tone });

	for (const e of s.commanderDamageEntries) {
		add(
			`cmd:${e.commanderId}`,
			`${e.damage}${e.lethalThreshold ? `/${e.lethalThreshold}` : ''} from ${shortName(e.shortName || e.commanderName)}`,
			`Commander damage from ${e.commanderName}.${e.lethalThreshold ? ` ${e.lethalThreshold} is lethal.` : ''}`,
			'bad'
		);
	}
	if (s.poison > 0) add('poison', `${s.poison} poison`, 'Ten poison counters and you lose.', 'bad');
	if (s.radCounters > 0) add('rad', `${s.radCounters} rad`, 'Mills that many cards each main phase.', 'bad');
	if (s.isMonarch) add('monarch', 'Monarch', 'Draws an extra card at the end of their turn.', 'gold');
	if (s.hasInitiative) add('initiative', 'Initiative', 'Ventures into Undercity each upkeep.', 'gold');
	if (s.energyCounters > 0) add('energy', `${s.energyCounters} energy`, 'Energy counters.', 'good');
	if (s.experienceCounters > 0) add('experience', `${s.experienceCounters} experience`, 'Experience counters.', 'good');
	if (s.speed > 0) add('speed', s.isMaxSpeed ? 'Max speed' : `Speed ${s.speed}`, 'Goes up once each turn when an opponent loses life on their turn.', 'good');
	if (s.ringLevel > 0) add('ring', `Ring ${s.ringLevel}/4`, s.ringAbilities.join(' '), 'gold');
	if (s.activeDungeon) {
		const d = s.activeDungeon;
		add('dungeon', d.roomName, `${d.dungeonName}, room ${d.roomIndex + 1} of ${d.totalRooms}: ${d.roomEffectText}`, 'gold');
	}
	if (s.completedDungeonCount > 0) {
		add('dungeons', `${s.completedDungeonCount} dungeon${s.completedDungeonCount > 1 ? 's' : ''} done`, list(s.completedDungeonNames), 'gold');
	}
	if (s.hasCitysBlessing) add('blessing', "City's blessing", "Has the city's blessing for the rest of the game.", 'gold');
	if (s.hasEnduringStory) add('storied', 'Storied', 'Has an enduring story for the rest of the game.', 'gold');
	if (s.cannotCastSpellsForRestOfGame || s.epicSpellNames.length) {
		add('epic', 'Epic', `Can't cast spells for the rest of the game.${s.epicSpellNames.length ? ` Copies each upkeep: ${list(s.epicSpellNames)}.` : ''}`, 'bad');
	}
	if (s.attackTaxPerCreature) {
		add('attack-tax', `${s.attackTaxPerCreature} to attack`, `Attackers pay ${s.attackTaxPerCreature} each${s.attackTaxSources.length ? ` (${list(s.attackTaxSources)})` : ''}.`);
	}
	if (s.commanderTaxAsLifePerCast !== null) {
		add('life-tax', 'Commander costs life', `Pays ${s.commanderTaxAsLifePerCast} life per earlier cast instead of mana.`);
	}
	for (const b of s.turnShieldBadges) add(`shield:${b.id}`, plain(b.label), b.description, 'good');
	for (const l of s.activeRuleLocks) add(`lock:${l.id}`, plain(l.label), l.description, l.tone === 'red' ? 'bad' : 'info');
	return out;
}

/** Mana waiting to be spent, including mana with restrictions. */
export function floatingMana(pool: Record<string, number>, s: PlayerStatusView): Array<{ id: string; symbol: string; amount: number; note: string }> {
	const out = Object.entries(pool)
		.filter(([, n]) => n > 0)
		.map(([c, n]) => ({ id: c, symbol: c, amount: n, note: '' }));
	for (const e of s.restrictedManaEntries) {
		for (const c of e.colors) out.push({ id: `${e.restriction}:${c.color}`, symbol: c.color, amount: c.amount, note: plain(e.label) });
	}
	return out;
}
