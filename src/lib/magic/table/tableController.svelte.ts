/**
 * State and actions for the game table. Components render this and call it; everything that asks the
 * rules engine what's legal goes through here, so another engine can be swapped in behind it.
 */
import { compileCard, describeModalModes } from '../compiler/index.ts';
import {
	checkAbilityActivationLegality,
	checkHandSpecialActionLegality,
	checkSpellCastLegality,
	checkSuspendLegality,
	computeCombatDamageForecast,
	getCastOptions,
	getEffectiveActivatedAbilities,
	getHandSpecialActions,
	getLandPlayOptions,
	getModalDisabledIndices,
	getPlayerCommanderIdentity,
	hasKeyword
} from '../engine.ts';
import type { ModalDef } from '../ir.ts';
import { canBlock } from '../runtime/combat.ts';
import { effectivePromptChoice, effectivePromptPurpose } from '../runtime/choices.ts';
import { effectiveCardForObject } from '../scryfall.ts';
import type {
	CardInstance,
	CastOption,
	ChoiceAnswer,
	EffectiveActivatedAbility,
	GameActionPayload,
	GameState,
	HandSpecialActionOption,
	LandPlayOption,
	ManaColor,
	PlayerGameState,
	ScryfallCard,
	StackItem,
	TargetRef
} from '../types.ts';
import { previewAbilityAutoTap, previewSpellAutoTap, type AutoTapPreviewResult } from '../ui/autoTapPreview.ts';
import {
	buildBoardViewModel,
	sortHandCards,
	type HandSortMode,
	type PermanentView
} from '../ui/boardViewModel.ts';
import {
	buildDeclareAttackersPayload,
	buildDeclareBlockersPayload,
	createEmptyCombatDraft,
	deriveTurnControlView,
	pruneStaleCombatDraft,
	toggleOrSelectBlocker,
	type CombatDraftState
} from '../ui/combatController.ts';
import {
	computeWeightProgress,
	isPromptCancellable,
	isSingleClickObjectChoice,
	resolveCardInstanceDisplay
} from '../ui/promptViewModel.ts';
import {
	beginAbilityTargeting,
	beginDropTargeting,
	beginModalTargeting,
	beginSpellTargeting,
	canClickTargetCandidate,
	confirmCurrentSlot,
	confirmSlotDivisions,
	getPendingTargetArrowRefs,
	optionChoosesX,
	requiredZoneDrawerForCurrentSlot,
	stepBackToPreviousSlot,
	toggleOrAdvanceTarget,
	type CastableZone,
	type TargetingSession,
	type TargetingTransitionResult
} from '../ui/targetingController.ts';
import { describeArrows, type ArrowSpec } from './arrows.ts';
import { boardPickCandidates, fitsInDock } from './boardPrompt.ts';
import { aimAttacker, assignBlocker, removeAttacker, type AttackAim } from './combatAim.ts';
import { chooseFocusedOpponent, seatOrder } from './focus.ts';
import { plain, personName } from './text.ts';
import { deriveTurnActions } from './turnFlow.ts';

export type Glow = 'act' | 'attack' | 'attacking' | 'block' | 'blocking' | 'danger' | 'target' | 'chosen' | 'tap' | null;

export interface ZonePanel {
	title: string;
	/** Read on every render, so the panel follows the game. */
	cards: () => CardInstance[];
	forTargeting?: boolean;
	/** The viewer's own graveyard, which they may put in order. */
	canReorder?: boolean;
}

interface CastChoice {
	inst: CardInstance;
	fromZone: CastableZone;
	options: CastOption[];
	landOptions: LandPlayOption[];
	zoneAbilities: EffectiveActivatedAbility[];
	specials: HandSpecialActionOption[];
	canSuspend: boolean;
}

interface CastExtras {
	optionalCostCounts?: Record<string, number>;
	costAidIds?: Record<string, string[]>;
	costAidColorChoices?: Record<string, ManaColor | 'generic'>;
}

export interface CastOptionSelection extends CastExtras {
	inst: CardInstance;
	fromZone: CastableZone;
	option: CastOption;
}

interface ModeChoice extends CastExtras {
	kind: 'spell' | 'ability';
	inst: CardInstance;
	modal: ModalDef;
	modeLabels: string[];
	disabledIndices: number[];
	allowAllModes?: boolean;
	fromZone?: CastableZone;
	xValue?: number;
	option?: CastOption;
	ability?: EffectiveActivatedAbility;
}

interface XChoice extends CastExtras {
	inst: CardInstance;
	fromZone: CastableZone;
	actionKind: 'cast_spell' | 'turn_face_up';
	castOption?: CastOption;
}

export interface DragState {
	kind: 'card' | 'attack' | 'block';
	inst: CardInstance;
	fromZone: CastableZone;
	x: number;
	y: number;
	/** Game id under the pointer that this drag can be dropped on. */
	overId: string | null;
	/** Released now, the card would be played. */
	willPlay: boolean;
	width: number;
}

interface Deps {
	gameState: () => GameState;
	viewerId: () => string;
	send: (action: GameActionPayload) => void | Promise<void>;
}

const DRAG_START_PX = 7;
const FOCUS_DWELL_MS = 420;
/** A press this soon after the button changed meaning was probably meant for the old meaning. */
const ARM_DELAY_MS = 320;

/**
 * After a tap, browsers send a click to whatever is under the finger by then. If the tap opened a
 * panel, that click would press something in it.
 */
function swallowNextClick(): void {
	const stop = (e: MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();
		off();
	};
	const off = () => {
		clearTimeout(timer);
		window.removeEventListener('click', stop, true);
		window.removeEventListener('pointerdown', off, true);
	};
	const timer = setTimeout(off, 400);
	window.addEventListener('click', stop, true);
	window.addEventListener('pointerdown', off, true);
}

export class TableController {
	#deps: Deps;

	combat = $state.raw<CombatDraftState>(createEmptyCombatDraft());
	targeting = $state.raw<TargetingSession | null>(null);
	castChoice = $state.raw<CastChoice | null>(null);
	modeChoice = $state.raw<ModeChoice | null>(null);
	xChoice = $state.raw<XChoice | null>(null);
	abilityMenu = $state.raw<CardInstance | null>(null);
	playerPanelId = $state<string | null>(null);
	zonePanel = $state.raw<ZonePanel | null>(null);
	inspected = $state.raw<{ card: ScryfallCard; inst: CardInstance | null; faceIndex: number } | null>(null);
	hovered = $state.raw<{ card: ScryfallCard; inst: CardInstance | null; el: HTMLElement | null } | null>(null);
	tapPreview = $state.raw<AutoTapPreviewResult | null>(null);
	drag = $state.raw<DragState | null>(null);
	#dragProbe = $state.raw<TargetingSession | null>(null);
	/** Card raised by a tap on a touch screen, to read before deciding. Tapping never casts it. */
	raisedId = $state<string | null>(null);
	/** Card on its way to the server, kept out of the hand meanwhile. */
	leavingId = $state<string | null>(null);
	busy = $state(false);
	/** Hold switches flipped here that the server hasn't confirmed yet. */
	#wantHeld = $state<Record<string, boolean>>({});
	#syncingHolds = false;
	notice = $state<{ id: number; text: string } | null>(null);
	pinnedId = $state<string | null>(null);
	focusId = $state<string | null>(null);
	picked = $state.raw<string[]>([]);
	handSort = $state<HandSortMode>('none');

	#noticeId = 0;
	#armKey = '';
	#armedAt = 0;
	#dwell: { id: string; timer: ReturnType<typeof setTimeout> } | null = null;

	constructor(deps: Deps) {
		this.#deps = deps;

		$effect(() => {
			const pruned = pruneStaleCombatDraft(this.combat, this.gs, this.me.playerId);
			if (pruned !== this.combat) this.combat = pruned;
		});
		$effect(() => {
			const next = chooseFocusedOpponent({
				gameState: this.gs,
				viewerId: this.me.playerId,
				pinnedId: this.pinnedId,
				currentId: this.focusId,
				busy: this.interacting
			});
			if (next !== this.focusId) this.focusId = next;
		});
		let lastPrompt: string | null = null;
		$effect(() => {
			const id = this.prompt?.id ?? null;
			if (id === lastPrompt) return;
			lastPrompt = id;
			const choice = this.promptChoice;
			this.picked = choice?.kind === 'chooseObjects' ? [...(choice.defaultObjectIds ?? [])] : [];
			if (id) this.cancel();
		});
		$effect(() => {
			const key = this.turnActions.armKey;
			if (key !== this.#armKey) {
				this.#armKey = key;
				this.#armedAt = performance.now();
			}
		});
	}

	// ── What's on the table ────────────────────────────────────────────────

	get gs(): GameState {
		return this.#deps.gameState();
	}
	me = $derived.by<PlayerGameState>(
		() => this.gs.players.find((p) => p.playerId === this.#deps.viewerId()) ?? this.gs.players[0]
	);
	opponents = $derived.by(() =>
		seatOrder(this.gs, this.me.playerId).map((id) => this.gs.players.find((p) => p.playerId === id)!)
	);
	active = $derived.by(() => this.gs.players[this.gs.activePlayerIndex]);
	priority = $derived.by(() => this.gs.players[this.gs.priorityPlayerIndex]);
	isMyTurn = $derived.by(() => this.active?.playerId === this.me.playerId);
	hasPriority = $derived.by(() => this.priority?.playerId === this.me.playerId);
	board = $derived.by(() => buildBoardViewModel(this.gs, this.me.playerId));
	myViews = $derived.by(() => [...this.board.frontRow, ...this.board.backRow]);
	hand = $derived.by(() => sortHandCards(this.me.hand, this.handSort, 'asc'));
	focused = $derived.by(() => this.opponents.find((p) => p.playerId === this.focusId) ?? this.opponents[0]);

	turn = $derived.by(() => deriveTurnControlView(this.gs, this.me, this.combat, this.targeting !== null));
	mayAttack = $derived.by(() =>
		this.myViews.some(
			(v) => v.isCreature && !v.perm.tapped && !v.perm.phasedOut && (!v.perm.summoningSick || v.hasHaste) && !v.hasDefender
		)
	);
	turnActions = $derived.by(() => {
		const waiting = this.board.waitingOnPlayerIds
			.filter((id) => id !== this.me.playerId)
			.map((id) => this.playerName(id));
		return deriveTurnActions({
			gameState: this.gs,
			viewer: this.me,
			turn: this.turn,
			draftAttackerCount: Object.keys(this.combat.draftAttackers).length,
			draftBlockerCount: Object.keys(this.combat.draftBlockers).length,
			mayAttack: this.mayAttack,
			waitingOnName: waiting.length > 0 ? waiting.join(', ') : null
		});
	});
	forecast = $derived.by(() => {
		const drafted: Record<string, { defenderPlayerId: string; defenderPlaneswalkerId?: string | null }> = {};
		for (const [id, defenderPlayerId] of Object.entries(this.combat.draftAttackers)) {
			drafted[id] = {
				defenderPlayerId,
				defenderPlaneswalkerId: this.combat.draftAttackerWalkers[id] || this.combat.draftAttackerBattles[id] || null
			};
		}
		return computeCombatDamageForecast(this.gs, drafted, this.combat.draftBlockers);
	});

	/** True while moving the board would disrupt what the player is doing. */
	interacting = $derived.by(
		() =>
			this.drag !== null ||
			this.targeting !== null ||
			this.pickIds !== null ||
			this.turn.isConfirmingAttackers ||
			this.combat.selectedBlockerId !== null
	);
	panelOpen = $derived.by(() =>
		Boolean(
			this.castChoice ||
				this.modeChoice ||
				this.xChoice ||
				this.abilityMenu ||
				this.zonePanel ||
				this.playerPanelId ||
				this.inspected ||
				this.targeting?.awaitingDivision ||
				this.panelPrompt
		)
	);

	playerName(id: string | null | undefined): string {
		if (id === this.me.playerId) return 'You';
		return personName(this.gs.players.find((p) => p.playerId === id)?.username ?? 'Someone');
	}

	// ── Prompts ────────────────────────────────────────────────────────────

	/** The prompt just answered: hidden right away rather than when the server replies. */
	#answeredId = $state<string | null>(null);
	prompt = $derived.by(
		() => this.gs.pendingPrompts.find((p) => p.playerId === this.me.playerId && p.id !== this.#answeredId) ?? null
	);
	promptChoice = $derived.by(() => (this.prompt ? effectivePromptChoice(this.prompt, this.gs) : null));
	promptPurpose = $derived.by(() => (this.prompt ? effectivePromptPurpose(this.prompt) : null));
	promptCancellable = $derived.by(() => isPromptCancellable(this.prompt, this.promptPurpose));
	isMulligan = $derived.by(() => this.promptPurpose === 'mulligan');
	/** Ids to pick from directly on the table. */
	pickIds = $derived.by<Set<string> | null>(() => {
		if (!this.promptChoice) return null;
		const ids = boardPickCandidates(this.gs, this.me.playerId, this.promptChoice);
		return ids ? new Set(ids) : null;
	});
	pickProgress = $derived.by(() =>
		this.promptChoice?.kind === 'chooseObjects' && this.pickIds
			? computeWeightProgress(this.picked, this.promptChoice)
			: null
	);
	dockPrompt = $derived.by(() =>
		this.prompt && this.promptChoice && this.promptPurpose && fitsInDock(this.promptChoice, this.promptPurpose)
			? this.prompt
			: null
	);
	/** Prompts that need the larger panel. */
	panelPrompt = $derived.by(() => (this.prompt && !this.dockPrompt && !this.pickIds && !this.isMulligan ? this.prompt : null));

	async answer(answer: ChoiceAnswer): Promise<void> {
		if (this.prompt) await this.sendChoice({ type: 'choice', promptId: this.prompt.id, answer });
	}
	async cancelPrompt(): Promise<void> {
		if (this.prompt) await this.sendChoice({ type: 'choice', promptId: this.prompt.id, cancel: true });
	}
	async sendChoice(action: Extract<GameActionPayload, { type: 'choice' }>): Promise<void> {
		if (this.busy) return;
		this.#answeredId = action.promptId;
		try {
			await this.send(action);
		} finally {
			// Still pending means it was refused, so ask again.
			this.#answeredId = null;
		}
	}
	async togglePick(id: string): Promise<void> {
		const choice = this.promptChoice;
		if (choice?.kind !== 'chooseObjects' || !this.pickIds?.has(id)) return;
		if (isSingleClickObjectChoice(choice)) {
			await this.answer({ kind: 'chooseObjects', objectIds: [id] });
			return;
		}
		if (this.picked.includes(id)) this.picked = this.picked.filter((x) => x !== id);
		else if (choice.max === 1) this.picked = [id];
		else if (this.picked.length < choice.max) this.picked = [...this.picked, id];
	}
	async confirmPick(): Promise<void> {
		if (this.pickProgress?.isReady) await this.answer({ kind: 'chooseObjects', objectIds: [...this.picked] });
	}

	// ── Sending actions ────────────────────────────────────────────────────

	async send(action: GameActionPayload, cardId?: string): Promise<void> {
		this.tapPreview = null;
		this.busy = true;
		if (cardId) this.leavingId = cardId;
		try {
			await this.#deps.send(action);
		} finally {
			this.busy = false;
			this.leavingId = null;
		}
	}

	say(text: string): void {
		this.notice = { id: ++this.#noticeId, text };
	}

	async primary(): Promise<void> {
		if (this.busy || performance.now() - this.#armedAt < ARM_DELAY_MS) return;
		if (this.targeting) return this.confirmTargets();
		if (this.pickIds) return this.confirmPick();
		if (this.prompt || this.panelOpen) return;
		const p = this.turnActions.primary;
		if (!p.enabled) return;
		if (p.kind === 'attack' || p.kind === 'block') {
			const payload =
				p.kind === 'attack' ? buildDeclareAttackersPayload(this.combat) : buildDeclareBlockersPayload(this.combat);
			await this.send(payload);
			this.combat = createEmptyCombatDraft();
			return;
		}
		await this.send({ type: p.kind === 'end_turn' ? 'end_turn' : 'pass_priority' });
	}
	async endTurn(): Promise<void> {
		if (this.busy || this.prompt || this.targeting || !this.turn.canPassToEndOfTurn) return;
		this.combat = createEmptyCombatDraft();
		await this.send({ type: 'end_turn' });
	}
	setYield(until: 'turn_end' | 'my_turn' | null): Promise<void> {
		return this.send({ type: 'set_yield', until });
	}
	toggleFullControl(): Promise<void> {
		return this.send({ type: 'toggle_full_control', enabled: !this.me.fullControl });
	}

	/** Backs out of whatever is in progress. Returns false if there was nothing to cancel. */
	cancel(): boolean {
		const had = Boolean(
			this.targeting || this.castChoice || this.modeChoice || this.xChoice || this.abilityMenu ||
				this.zonePanel || this.playerPanelId || this.inspected || this.drag || this.combat.selectedBlockerId || this.raisedId
		);
		this.targeting = null;
		this.castChoice = null;
		this.modeChoice = null;
		this.xChoice = null;
		this.abilityMenu = null;
		this.zonePanel = null;
		this.playerPanelId = null;
		this.inspected = null;
		if (this.raisedId) this.lower();
		this.tapPreview = null;
		this.#endDrag();
		if (this.combat.selectedBlockerId) this.combat = { ...this.combat, selectedBlockerId: null };
		return had;
	}

	// ── Looking at things ──────────────────────────────────────────────────

	focusOpponent(id: string): void {
		this.pinnedId = this.pinnedId === id ? null : id;
		if (this.pinnedId) this.focusId = id;
	}
	hover(card: ScryfallCard, inst: CardInstance | null, el: HTMLElement | null): void {
		if (!this.drag) this.hovered = { card, inst, el };
	}
	unhover(): void {
		this.hovered = null;
	}
	inspect(card: ScryfallCard, inst: CardInstance | null = null, faceIndex = 0): void {
		const shown = inst ? resolveCardInstanceDisplay(inst, inst.zone, this.me.playerId).displayCard : card;
		const secret = inst?.isFaceDown && inst.controllerId !== this.me.playerId && inst.ownerId !== this.me.playerId;
		this.hovered = null;
		this.inspected = { card: shown, inst: secret ? null : inst, faceIndex };
	}
	openZone(player: PlayerGameState, zone: 'graveyard' | 'exile'): void {
		const mine = player.playerId === this.me.playerId;
		const id = player.playerId;
		this.zonePanel = {
			title: mine ? `Your ${zone}` : `${personName(player.username)}'s ${zone}`,
			cards: () => this.gs.players.find((p) => p.playerId === id)?.[zone] ?? [],
			canReorder: mine && zone === 'graveyard'
		};
	}
	openRevealedHand(player: PlayerGameState): void {
		const id = player.playerId;
		this.zonePanel = {
			title: `Known cards in ${personName(player.username)}'s hand`,
			cards: () => this.board.revealedOpponentHandsByPlayerId[id] ?? []
		};
	}
	status(id: string) {
		return this.board.playerStatusesById[id];
	}

	/** How a permanent, player or stack item should be highlighted. */
	glow(id: string): Glow {
		if (this.targeting || this.#dragProbe) {
			if (this.targeting && getPendingTargetArrowRefs(this.targeting).some((t) => t.id === id)) return 'chosen';
			return this.isLegalTarget(id) ? 'target' : null;
		}
		if (this.pickIds) return this.picked.includes(id) ? 'chosen' : this.pickIds.has(id) ? 'target' : null;
		if (this.combat.draftAttackers[id]) return 'attacking';
		if (this.combat.draftBlockers[id] || this.combat.selectedBlockerId === id) return 'blocking';
		const attack = this.gs.combat.attackers.find((a) => a.attackerInstanceId === id);
		if (attack) {
			if (this.drag?.kind === 'block' || this.combat.selectedBlockerId) {
				return this.#canBlockPair(this.drag?.inst.instanceId ?? this.combat.selectedBlockerId, id) ? 'target' : null;
			}
			return attack.defenderPlayerId === this.me.playerId ? 'danger' : 'attacking';
		}
		if (this.gs.combat.attackers.some((a) => a.blockerInstanceIds.includes(id))) return 'blocking';
		if (this.drag?.kind === 'attack') return this.#attackAim(id) ? 'target' : null;
		if (this.tapPreview?.tappedPermanentIds.includes(id)) return 'tap';
		const view = this.board.permanentsById[id];
		if (!view || view.controllerId !== this.me.playerId || this.prompt) return null;
		if (this.turn.isConfirmingAttackers && view.actableSummary.canAttackNow) return 'attack';
		if (this.#blocks.has(id)) return 'block';
		// Mana is tapped automatically, so making mana alone isn't worth pointing out.
		const can = view.actableSummary;
		const useful =
			can.activatedAbilities.some((ab) => !ab.isManaAbility && can.legalActivatedAbilityIds.includes(ab.id)) ||
			can.turnFaceUp?.legal ||
			can.unlockableFaces.some((f) => f.check.ok) ||
			can.preparationCopyOption;
		if (useful) return 'act';
		return null;
	}

	/** Things to click on an opponent's board, so a board that isn't shown can say so. */
	targetCountFor(playerId: string): number {
		if (!this.targeting && !this.#dragProbe && !this.pickIds) return 0;
		return (this.board.opponentBoardsById[playerId] ?? []).filter((v) => {
			const g = this.glow(v.instanceId);
			return g === 'target' || g === 'chosen';
		}).length;
	}

	#refFor(id: string): TargetRef | null {
		const view = this.board.permanentsById[id];
		if (view) return { kind: 'permanent', id, label: view.displayCard.name };
		const player = this.gs.players.find((p) => p.playerId === id);
		if (player) return { kind: 'player', id, label: personName(player.username) };
		const item = this.gs.stack.find((s) => s.id === id);
		return item ? { kind: 'stack', id, label: item.title } : null;
	}
	isLegalTarget(id: string): boolean {
		const session = this.targeting ?? this.#dragProbe;
		const ref = session && this.#refFor(id);
		return Boolean(ref && canClickTargetCandidate(this.gs, this.me.playerId, session, ref));
	}

	arrows = $derived.by<ArrowSpec[]>(() => {
		const d = this.drag;
		const combatDrag = d && d.kind !== 'card' ? d : null;
		const draft =
			combatDrag?.kind === 'attack' ? removeAttacker(this.combat, combatDrag.inst.instanceId) : this.combat;
		const selected = this.combat.selectedBlockerId;
		return describeArrows({
			gameState: this.gs,
			draft,
			hoveredId: this.hovered?.inst?.instanceId ?? null,
			aiming: combatDrag
				? {
						from: combatDrag.inst.instanceId,
						chosen: combatDrag.overId ? [combatDrag.overId] : [],
						followPointer: !combatDrag.overId,
						kind: combatDrag.kind as 'attack' | 'block'
					}
				: this.targeting
					? {
							from: this.targeting.instanceId,
							chosen: getPendingTargetArrowRefs(this.targeting).map((t) => t.id),
							followPointer: !this.targeting.awaitingDivision && !this.zonePanel,
							kind: 'target'
						}
					: selected
						? { from: selected, chosen: [], followPointer: true, kind: 'block' }
						: null
		});
	});

	// ── Clicking ───────────────────────────────────────────────────────────

	async clickPlayer(id: string): Promise<void> {
		if (this.pickIds?.has(id)) return this.togglePick(id);
		if (this.targeting && this.isLegalTarget(id)) return this.#pickTarget(this.#refFor(id)!);
		if (id !== this.me.playerId) this.focusOpponent(id);
	}

	async clickStack(item: StackItem): Promise<void> {
		if (this.pickIds?.has(item.id)) return this.togglePick(item.id);
		if (this.targeting && this.isLegalTarget(item.id)) return this.#pickTarget(this.#refFor(item.id)!);
		if (!item.isFaceDown) this.inspect(item.card, null, item.faceIndex ?? 0);
	}

	async clickPermanent(view: PermanentView): Promise<void> {
		const id = view.instanceId;
		if (this.pickIds) return this.togglePick(id);
		if (this.targeting) {
			if (this.isLegalTarget(id)) await this.#pickTarget(this.#refFor(id)!);
			return;
		}
		const mine = view.controllerId === this.me.playerId;
		if (this.turn.isConfirmingAttackers && this.hasPriority) {
			if (mine && view.isCreature && (this.combat.draftAttackers[id] || view.actableSummary.canAttackNow)) {
				this.combat = this.combat.draftAttackers[id]
					? removeAttacker(this.combat, id)
					: aimAttacker(this.combat, id, { kind: 'player', playerId: this.attackTargetId });
				return;
			}
		}
		if (this.turn.isConfirmingBlockers) {
			if (mine && view.isCreature) {
				const only = [...(this.#blocks.get(id) ?? [])];
				if (only.length === 0) this.say(`${view.displayCard.name} can't block any of the attackers.`);
				else if (only.length === 1 && !this.combat.draftBlockers[id]) this.combat = assignBlocker(this.combat, id, only[0]);
				else this.combat = toggleOrSelectBlocker(this.combat, view, this.gs, this.me.playerId);
				return;
			}
			const blocker = this.combat.selectedBlockerId;
			if (blocker && this.#canBlockPair(blocker, id)) {
				this.combat = assignBlocker(this.combat, blocker, id);
				return;
			}
		}
		if (!mine) {
			this.inspect(view.displayCard.card, view.perm);
			return;
		}
		const s = view.actableSummary;
		if (s.isSingleTapManaOnly) {
			if (s.isActable) await this.send({ type: 'tap_mana', instanceId: id });
			return;
		}
		// Always the menu, even for a single ability: one click shouldn't spend something by surprise.
		if (s.activatedAbilities.length || s.unlockableFaces.length || view.roomDoors.some((d) => !d.unlocked) || s.turnFaceUp || s.preparationCopyFaceName) {
			this.abilityMenu = view.perm;
			return;
		}
		this.inspect(view.displayCard.card, view.perm);
	}

	/** Who new attackers go after: the opponent on screen, if they can be attacked. */
	attackTargetId = $derived.by(() => {
		const f = this.focused;
		return (f && !f.lost ? f : this.opponents.find((p) => !p.lost) ?? this.opponents[0])?.playerId ?? '';
	});
	canAttackWithAll = $derived.by(
		() => this.turn.isConfirmingAttackers && this.hasPriority && !this.prompt && this.myViews.some((v) => v.actableSummary.canAttackNow && !this.combat.draftAttackers[v.instanceId])
	);
	attackWithAll(): void {
		let draft = this.combat;
		for (const v of this.myViews) {
			if (v.actableSummary.canAttackNow && !draft.draftAttackers[v.instanceId]) {
				draft = aimAttacker(draft, v.instanceId, { kind: 'player', playerId: this.attackTargetId });
			}
		}
		this.combat = draft;
	}
	clearCombat(): void {
		this.combat = createEmptyCombatDraft();
	}

	#attackAim(id: string): AttackAim | null {
		const player = this.gs.players.find((p) => p.playerId === id);
		if (player) return player.playerId !== this.me.playerId && !player.lost ? { kind: 'player', playerId: id } : null;
		const v = this.board.permanentsById[id];
		if (!v) return null;
		if (v.isBattle && v.canBeAttackedAsBattle && v.protectorId && v.protectorId !== this.me.playerId) {
			return { kind: 'battle', playerId: v.protectorId, id };
		}
		if (v.isPlaneswalker && v.controllerId !== this.me.playerId) return { kind: 'planeswalker', playerId: v.controllerId, id };
		return null;
	}
	/** For each creature that can block: the attackers it may legally block. */
	#blocks = $derived.by(() => {
		const out = new Map<string, Set<string>>();
		if (!this.turn.isConfirmingBlockers) return out;
		const attackers = this.gs.combat.attackers
			.filter((a) => a.defenderPlayerId === this.me.playerId)
			.flatMap((a) => this.board.permanentsById[a.attackerInstanceId]?.perm ?? []);
		for (const v of this.myViews) {
			if (!v.actableSummary.canBlockNow) continue;
			const can = attackers.filter((a) => canBlock(this.gs, v.perm, a)).map((a) => a.instanceId);
			if (can.length) out.set(v.instanceId, new Set(can));
		}
		return out;
	});
	#canBlockPair(blockerId: string | null | undefined, attackerId: string): boolean {
		return Boolean(blockerId && this.#blocks.get(blockerId)?.has(attackerId));
	}

	// ── Playing cards ──────────────────────────────────────────────────────

	zoneAbilities(inst: CardInstance, zone: 'hand' | 'graveyard'): EffectiveActivatedAbility[] {
		if (inst.zone !== zone) return [];
		const cached = zone === 'hand' ? this.board.handPlayabilityById[inst.instanceId] : undefined;
		if (cached) return cached.zoneActivatedAbilities;
		return getEffectiveActivatedAbilities(this.gs, this.me, inst, getPlayerCommanderIdentity(this.me)).filter(
			(ab) =>
				!ab.isManaAbility &&
				Boolean(ab.activationZones?.includes(zone)) &&
				checkAbilityActivationLegality(this.gs, this.me.playerId, inst, ab).ok
		);
	}

	canPlay(inst: CardInstance, zone: CastableZone): boolean {
		if (this.me.lost || this.gs.status !== 'active' || !this.hasPriority || this.prompt || this.targeting) return false;
		const id = inst.instanceId;
		const b = this.board;
		switch (zone) {
			case 'hand':
				return Boolean(b.handPlayabilityById[id]?.playable);
			case 'command':
				return Boolean(b.commandPlayabilityById[id]);
			case 'graveyard':
				return b.playableGraveyardIds.includes(id);
			case 'exile':
				return b.playableExileIds.includes(id);
			case 'library':
				return Boolean(b.topOfLibraryView?.canPlayOrCast && b.topOfLibraryView.topCard?.instanceId === id);
			case 'battlefield':
				return Boolean(b.permanentsById[id]?.actableSummary.preparationCopyOption);
		}
	}

	isLand(inst: CardInstance): boolean {
		return compileCard(effectiveCardForObject(inst)).faces[0]?.characteristics.types.includes('Land') ?? false;
	}

	/** Hand cards that can be used outside your own main phase, so holding for them makes sense. */
	readonly holdable = $derived.by(() => {
		const identity = getPlayerCommanderIdentity(this.me);
		return new Set(
			this.me.hand
				.filter(
					(c) =>
						compileCard(effectiveCardForObject(c)).faces.some((f) => f.characteristics.types.includes('Instant')) ||
						hasKeyword(c, 'Flash', this.gs) ||
						getHandSpecialActions(this.gs, this.me.playerId, c).length > 0 ||
						getEffectiveActivatedAbilities(this.gs, this.me, c, identity).some((a) => !a.isManaAbility && a.activationZones?.includes('hand'))
				)
				.map((c) => c.instanceId)
		);
	});
	isHeld(inst: CardInstance): boolean {
		return this.#wantHeld[inst.instanceId] ?? this.#heldOnServer(inst.instanceId);
	}
	#heldOnServer(id: string): boolean {
		return this.me.heldCardIds?.includes(id) ?? false;
	}
	/** Held: the game stops whenever this card can be cast. Not held: it never stops for it. */
	async toggleHold(inst: CardInstance): Promise<void> {
		const id = inst.instanceId;
		// The switch moves at once; the server catches up, including with a tap made meanwhile.
		this.#wantHeld = { ...this.#wantHeld, [id]: !this.isHeld(inst) };
		if (this.#syncingHolds) return;
		this.#syncingHolds = true;
		try {
			for (let tries = 0; tries < 4; tries++) {
				while (this.busy) await new Promise((r) => setTimeout(r, 60));
				const next = Object.entries(this.#wantHeld).find(([k, on]) => on !== this.#heldOnServer(k));
				if (!next) break;
				await this.send({ type: 'hold_card', instanceId: next[0], hold: next[1] });
			}
		} finally {
			this.#wantHeld = {};
			this.#syncingHolds = false;
		}
	}
	/** Held cards to ask about now, when that's the reason for the stop. */
	readonly asking = $derived.by((): CardInstance[] => {
		if (!this.hasPriority || this.prompt || this.targeting || this.me.fullControl) return [];
		const ownMain = this.isMyTurn && this.gs.stack.length === 0 && (this.gs.phase === 'main1' || this.gs.phase === 'main2');
		if (ownMain || this.turn.isConfirmingAttackers || this.turn.isConfirmingBlockers) return [];
		return this.hand.filter((c) => this.isHeld(c) && this.canPlay(c, 'hand'));
	});

	/** Plain-language reason a card can't be played, for when someone tries. */
	whyNot(inst: CardInstance, zone: CastableZone): string {
		if (this.prompt || this.targeting) return 'Finish the current choice first.';
		if (!this.hasPriority) return `Wait for ${this.playerName(this.priority?.playerId)} to finish.`;
		if (this.isLand(inst)) {
			if (!this.isMyTurn) return 'You can only play lands on your turn.';
			if (this.me.landsPlayedThisTurn >= this.me.maxLandsPerTurn) return "You've already played a land this turn.";
			return 'You can only play lands in a main phase with nothing waiting to resolve.';
		}
		const res = checkSpellCastLegality(this.gs, this.me.playerId, inst, zone === 'battlefield' ? 'battlefield' : zone, 0);
		return plain(res.ok ? '' : res.error) || "You can't play that right now.";
	}

	previewCost(inst: CardInstance): void {
		if (this.panelOpen || this.targeting) return;
		const p = previewSpellAutoTap(this.gs, this.me.playerId, inst.instanceId);
		this.tapPreview = p.canAutoTap ? p : null;
	}
	previewCastOption(ctx: Omit<CastOptionSelection, 'inst' | 'fromZone'> | null): void {
		if (!ctx || !this.castChoice) {
			this.tapPreview = null;
			return;
		}
		const p = previewSpellAutoTap(this.gs, this.me.playerId, this.castChoice.inst.instanceId, ctx.option, {
			optionalCostCounts: ctx.optionalCostCounts
		});
		const aids = (ctx.option.paymentAids ?? [])
			.filter((a) => a.kind === 'tapPermanent')
			.flatMap((a) => ctx.costAidIds?.[a.id] ?? []);
		const tapped = [...new Set([...p.tappedPermanentIds, ...aids])];
		this.tapPreview = p.canAutoTap || aids.length > 0 ? { ...p, tappedPermanentIds: tapped } : null;
	}
	previewAbility(ability: EffectiveActivatedAbility | null): void {
		if (!ability || !this.abilityMenu) {
			this.tapPreview = null;
			return;
		}
		const p = previewAbilityAutoTap(this.gs, this.me.playerId, this.abilityMenu.instanceId, ability);
		this.tapPreview = p.canAutoTap ? p : null;
	}

	/** The raised card and where it is, unless the game is asking for something else. */
	get raised(): { inst: CardInstance; zone: CastableZone } | null {
		if (!this.raisedId || this.targeting || this.prompt) return null;
		const inHand = this.hand.find((c) => c.instanceId === this.raisedId);
		if (inHand) return { inst: inHand, zone: 'hand' };
		const commander = this.me.command.find((c) => c.instanceId === this.raisedId);
		if (commander) return { inst: commander, zone: 'command' };
		const top = this.board.topOfLibraryView?.topCard;
		return top?.instanceId === this.raisedId ? { inst: top, zone: 'library' } : null;
	}
	/** Touch: a tap lifts the card up to read, another tap puts it back. */
	raise(inst: CardInstance, zone: CastableZone, el: HTMLElement | null = null): void {
		const again = this.raisedId === inst.instanceId;
		this.lower();
		if (again) return;
		this.raisedId = inst.instanceId;
		if (el) this.hover(inst.card, inst, el);
		if (this.canPlay(inst, zone)) this.previewCost(inst);
	}
	lower(): void {
		this.raisedId = null;
		this.tapPreview = null;
		this.hovered = null;
	}

	/** Plays a card from any zone, asking only for what isn't already decided. */
	async play(inst: CardInstance, fromZone: CastableZone): Promise<void> {
		if (this.raisedId) {
			this.raisedId = null;
			this.hovered = null;
		}
		if (!this.canPlay(inst, fromZone)) {
			this.say(this.whyNot(inst, fromZone));
			return;
		}
		const abilities = fromZone === 'hand' || fromZone === 'graveyard' ? this.zoneAbilities(inst, fromZone) : [];
		const landZone = fromZone === 'command' || fromZone === 'battlefield' ? null : fromZone;
		const lands = landZone ? getLandPlayOptions(this.gs, this.me.playerId, inst, landZone) : [];
		const casts = getCastOptions(this.gs, this.me.playerId, inst, fromZone);

		const inHand = fromZone === 'hand';
		const canSuspend = inHand && checkSuspendLegality(this.gs, this.me.playerId, inst).ok;
		const specials = inHand
			? getHandSpecialActions(this.gs, this.me.playerId, inst).filter(
					(sa) => checkHandSpecialActionLegality(this.gs, this.me.playerId, inst, sa.id).ok
				)
			: [];

		if (lands.length + casts.length + abilities.length + specials.length + (canSuspend ? 1 : 0) === 1) {
			if (lands.length) return this.playLand(inst, fromZone, lands[0].faceIndex);
			if (abilities.length) return this.activate(inst, abilities[0]);
			if (specials.length) return this.specialAction(inst, specials[0]);
			if (canSuspend) return this.suspend(inst);
			const only = casts[0];
			if (!only.optionalAdditionalCosts?.length && !only.paymentAids?.length) {
				return this.castWith({ inst, fromZone, option: only });
			}
		}
		this.tapPreview = null;
		this.castChoice = { inst, fromZone, options: casts, landOptions: lands, zoneAbilities: abilities, specials, canSuspend };
	}

	suspend(inst: CardInstance): Promise<void> {
		this.castChoice = null;
		return this.send({ type: 'suspend_card', instanceId: inst.instanceId }, inst.instanceId);
	}
	specialAction(inst: CardInstance, action: HandSpecialActionOption): Promise<void> {
		this.castChoice = null;
		return this.send({ type: 'hand_special_action', instanceId: inst.instanceId, actionId: action.id }, inst.instanceId);
	}
	turnFaceUp(inst: CardInstance, choosesX: boolean): Promise<void> | void {
		this.abilityMenu = null;
		if (choosesX) {
			this.xChoice = { inst, fromZone: 'battlefield', actionKind: 'turn_face_up' };
			return;
		}
		return this.send({ type: 'turn_face_up', instanceId: inst.instanceId });
	}
	unlockDoor(inst: CardInstance, faceIndex: number): Promise<void> {
		this.abilityMenu = null;
		return this.send({ type: 'unlock_room_door', instanceId: inst.instanceId, faceIndex });
	}
	castPrepared(inst: CardInstance, option: CastOption): Promise<void> {
		this.abilityMenu = null;
		return this.castWith({ inst, fromZone: 'battlefield', option });
	}

	playLand(inst: CardInstance, fromZone: CastableZone, faceIndex?: number): Promise<void> {
		this.castChoice = null;
		return this.send(
			{ type: 'play_land', instanceId: inst.instanceId, fromZone: fromZone as 'hand' | 'exile' | 'library' | 'graveyard', faceIndex },
			inst.instanceId
		);
	}

	async castWith(sel: CastOptionSelection): Promise<void> {
		this.castChoice = null;
		this.tapPreview = null;
		const counts = Object.fromEntries(Object.entries(sel.optionalCostCounts ?? {}).filter(([, v]) => v > 0));
		const extras: CastExtras = {
			...(Object.keys(counts).length ? { optionalCostCounts: counts } : {}),
			...(sel.costAidIds ? { costAidIds: sel.costAidIds } : {}),
			...(sel.costAidColorChoices ? { costAidColorChoices: sel.costAidColorChoices } : {})
		};
		if (optionChoosesX(sel.option, extras.optionalCostCounts)) {
			this.xChoice = { inst: sel.inst, fromZone: sel.fromZone, actionKind: 'cast_spell', castOption: sel.option, ...extras };
			return;
		}
		await this.#startCast(sel.inst, sel.fromZone, 0, sel.option, extras);
	}

	async #startCast(inst: CardInstance, fromZone: CastableZone, xValue: number, option: CastOption | undefined, extras: CastExtras) {
		const res = beginSpellTargeting({ inst, fromZone, xValue, option, ...extras, gameState: this.gs, actorId: this.me.playerId });
		await this.#apply(res, { kind: 'spell', inst, fromZone, xValue, option, ...extras });
	}

	async activate(inst: CardInstance, ability: EffectiveActivatedAbility): Promise<void> {
		this.castChoice = null;
		this.abilityMenu = null;
		this.tapPreview = null;
		await this.#apply(beginAbilityTargeting({ inst, ability, gameState: this.gs, actorId: this.me.playerId }), {
			kind: 'ability',
			inst,
			ability
		});
	}

	async confirmX(x: number): Promise<void> {
		const c = this.xChoice;
		this.xChoice = null;
		if (!c) return;
		if (c.actionKind === 'turn_face_up') {
			await this.send({ type: 'turn_face_up', instanceId: c.inst.instanceId, xValue: x });
			return;
		}
		const { optionalCostCounts, costAidIds, costAidColorChoices } = c;
		await this.#startCast(c.inst, c.fromZone, x, c.castOption, { optionalCostCounts, costAidIds, costAidColorChoices });
	}

	async confirmModes(chosenModes: number[]): Promise<void> {
		const c = this.modeChoice;
		this.modeChoice = null;
		if (!c) return;
		const common = { inst: c.inst, modal: c.modal, chosenModes, allowAllModes: c.allowAllModes, gameState: this.gs, actorId: this.me.playerId };
		if (c.kind === 'spell' && c.fromZone) {
			await this.#apply(
				beginModalTargeting({
					...common,
					kind: 'spell',
					fromZone: c.fromZone,
					xValue: c.xValue ?? 0,
					option: c.option,
					optionalCostCounts: c.optionalCostCounts,
					costAidIds: c.costAidIds,
					costAidColorChoices: c.costAidColorChoices
				})
			);
		} else if (c.kind === 'ability' && c.ability) {
			await this.#apply(beginModalTargeting({ ...common, kind: 'ability', ability: c.ability }));
		}
	}

	async #apply(res: TargetingTransitionResult, ctx?: Omit<ModeChoice, 'modal' | 'modeLabels' | 'disabledIndices'>) {
		if (res.status === 'invalid') {
			this.say(plain(res.error));
			return;
		}
		if (res.status === 'ready_to_submit') {
			this.#setSession(null);
			const id = 'instanceId' in res.payload && res.payload.type === 'cast_spell' ? res.payload.instanceId : undefined;
			await this.send(res.payload, id);
			return;
		}
		if (res.status === 'needs_mode_picker') {
			if (!ctx) return;
			const card = effectiveCardForObject(ctx.inst);
			const ab = ctx.kind === 'ability' ? ctx.ability : undefined;
			const face = (ctx.kind === 'spell' ? ctx.option?.faceIndex : ab?.faceIndex) ?? 0;
			this.modeChoice = {
				...ctx,
				modal: res.modal,
				disabledIndices: getModalDisabledIndices(
					this.gs, this.me.playerId, card, ctx.inst, res.modal,
					ctx.kind === 'ability' ? ctx.inst.usedModalModesThisTurn : undefined
				),
				modeLabels: ab?.grantedAbilityText
					? describeModalModes(card, res.modal, face, ab.grantedAbilityText)
					: describeModalModes(ab?.grantSourceCard ?? card, res.modal, ab?.grantSourceCard ? (ab.grantFaceIndex ?? 0) : face)
			};
			return;
		}
		this.#setSession(res.session);
	}

	// ── Targets ────────────────────────────────────────────────────────────

	#setSession(next: TargetingSession | null): void {
		this.targeting = next;
		this.tapPreview = null;
		const need = next ? requiredZoneDrawerForCurrentSlot(next, this.me.playerId, this.gs) : null;
		if (next && need) this.zonePanel = this.#targetZone(next, need.zone);
		else if (this.zonePanel?.forTargeting) this.zonePanel = null;
	}
	#targetZone(session: TargetingSession, zone: 'graveyard' | 'exile'): ZonePanel {
		const who = session.currentRequirement.controllerFilter;
		const ownerIds = this.gs.players
			.filter((p) =>
				who === 'you' ? p.playerId === this.me.playerId : who === 'opponent' ? p.playerId !== this.me.playerId : true
			)
			.map((p) => p.playerId);
		return {
			title: `Choose from ${who === 'you' ? 'your ' : ''}${zone === 'graveyard' ? (who === 'you' ? 'graveyard' : 'graveyards') : 'exile'}`,
			cards: () => ownerIds.flatMap((id) => this.gs.players.find((p) => p.playerId === id)?.[zone] ?? []),
			forTargeting: true
		};
	}
	async #pickTarget(ref: TargetRef): Promise<void> {
		if (this.targeting) await this.#apply(toggleOrAdvanceTarget(this.gs, this.me.playerId, this.targeting, ref));
	}
	pickZoneTarget(ref: TargetRef): Promise<void> {
		return this.#pickTarget(ref);
	}
	canTargetZoneCard(inst: CardInstance): boolean {
		if (!this.targeting) return false;
		return canClickTargetCandidate(this.gs, this.me.playerId, this.targeting, {
			kind: inst.zone === 'exile' ? 'exile_card' : 'graveyard_card',
			id: inst.instanceId,
			label: resolveCardInstanceDisplay(inst, inst.zone, this.me.playerId).displayCard.name
		});
	}
	async confirmTargets(): Promise<void> {
		if (this.targeting) await this.#apply(confirmCurrentSlot(this.targeting));
	}
	async confirmDivision(d: Record<string, number>): Promise<void> {
		if (this.targeting) await this.#apply(confirmSlotDivisions(this.targeting, d));
	}
	backTarget(): void {
		if (this.targeting) this.#setSession(stepBackToPreviousSlot(this.targeting));
	}
	reopenZone(zone: 'graveyard' | 'exile'): void {
		if (this.targeting) this.zonePanel = this.#targetZone(this.targeting, zone);
	}

	// ── Dragging ───────────────────────────────────────────────────────────

	/**
	 * Tracks a press on a card. Moving starts a drag, lifting in place counts as a click, and holding
	 * still on a touch screen opens the card. Pointer events cover mouse, touch and pen alike.
	 */
	press(
		e: PointerEvent,
		opts: {
			inst: CardInstance;
			fromZone: CastableZone;
			card: ScryfallCard;
			/** What moving the pointer does. `null` means it can't be dragged now. */
			drag: DragState['kind'] | null;
			onClick: (pointerType: string) => void;
		}
	): void {
		if (e.button !== 0) return;
		const el = e.currentTarget as HTMLElement;
		const start = { x: e.clientX, y: e.clientY };
		const pointerId = e.pointerId;
		const touch = e.pointerType !== 'mouse';
		let dragging = false;
		let held = false;
		let refused = false;

		const holdTimer = touch
			? setTimeout(() => {
					if (dragging) return;
					held = true;
					this.inspect(opts.card, opts.inst);
				}, 450)
			: undefined;

		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== pointerId || held) return;
			if (!dragging) {
				if (refused || Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_START_PX) return;
				clearTimeout(holdTimer);
				if (!opts.drag) {
					refused = true;
					if (opts.fromZone !== 'battlefield' && !this.canPlay(opts.inst, opts.fromZone) && start.y - ev.clientY > 4) {
						this.say(this.whyNot(opts.inst, opts.fromZone));
					}
					return;
				}
				dragging = true;
				this.#beginDrag(opts.drag, opts.inst, opts.fromZone, el.getBoundingClientRect().width);
			}
			this.#moveDrag(ev.clientX, ev.clientY);
		};
		const done = (ev: PointerEvent, cancelled: boolean) => {
			if (ev.pointerId !== pointerId) return;
			clearTimeout(holdTimer);
			if (touch) swallowNextClick();
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', up);
			window.removeEventListener('pointercancel', abort);
			if (held) return;
			if (dragging) {
				if (cancelled) this.#endDrag();
				else void this.#drop();
			} else if (!cancelled && !refused) {
				opts.onClick(ev.pointerType);
			}
		};
		const up = (ev: PointerEvent) => done(ev, false);
		const abort = (ev: PointerEvent) => done(ev, true);
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', up);
		window.addEventListener('pointercancel', abort);
	}

	#beginDrag(kind: DragState['kind'], inst: CardInstance, fromZone: CastableZone, width: number): void {
		this.hovered = null;
		this.raisedId = null;
		this.drag = { kind, inst, fromZone, x: 0, y: 0, overId: null, willPlay: false, width };
		if (kind !== 'card') return;
		this.previewCost(inst);
		// Light up legal targets straight away when the card has a single way to be cast.
		const casts = getCastOptions(this.gs, this.me.playerId, inst, fromZone);
		if (casts.length === 1 && !casts[0].choosesX) {
			const res = beginSpellTargeting({ inst, fromZone, xValue: 0, option: casts[0], gameState: this.gs, actorId: this.me.playerId });
			if (res.status === 'targeting') this.#dragProbe = res.session;
		}
	}

	#moveDrag(x: number, y: number): void {
		const d = this.drag;
		if (!d) return;
		let overId: string | null = null;
		let overHand = false;
		let overPlate: string | null = null;
		for (const el of document.elementsFromPoint(x, y)) {
			if (!(el instanceof HTMLElement)) continue;
			if (el.closest('[data-hand-zone]')) overHand = true;
			const plate = el.closest<HTMLElement>('[data-plate]')?.dataset.plate;
			if (plate) overPlate ??= plate;
			const id = el.closest<HTMLElement>('[data-game-id]')?.dataset.gameId;
			if (!overId && id && id !== d.inst.instanceId && this.#canDropOn(d, id)) overId = id;
		}
		// Anywhere on an opponent's board counts as aiming at that player.
		if (d.kind === 'attack' && !overId) {
			const area = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-board-of]')?.dataset.boardOf;
			if (area && this.#attackAim(area)) overId = area;
		}
		this.#dwellOn(overPlate);
		this.drag = { ...d, x, y, overId, willPlay: d.kind === 'card' && !overHand };
	}

	#canDropOn(d: DragState, id: string): boolean {
		if (d.kind === 'attack') return this.#attackAim(id) !== null;
		if (d.kind === 'block') return this.#canBlockPair(d.inst.instanceId, id);
		return this.#dragProbe !== null && this.isLegalTarget(id);
	}

	/** Resting a drag on an opponent's plate opens their board. */
	#dwellOn(playerId: string | null): void {
		if (this.#dwell?.id === playerId) return;
		if (this.#dwell) clearTimeout(this.#dwell.timer);
		this.#dwell = null;
		if (!playerId || playerId === this.focusId || playerId === this.me.playerId) return;
		this.#dwell = { id: playerId, timer: setTimeout(() => (this.focusId = playerId), FOCUS_DWELL_MS) };
	}

	#endDrag(): void {
		this.#dwellOn(null);
		this.drag = null;
		this.#dragProbe = null;
		this.tapPreview = null;
	}

	async #drop(): Promise<void> {
		const d = this.drag;
		const ref = d?.overId ? this.#refFor(d.overId) : null;
		this.#endDrag();
		if (!d) return;
		const id = d.inst.instanceId;
		if (d.kind === 'attack') {
			const aim = d.overId ? this.#attackAim(d.overId) : null;
			if (aim) this.combat = aimAttacker(this.combat, id, aim);
			return;
		}
		if (d.kind === 'block') {
			if (d.overId) this.combat = assignBlocker(this.combat, id, d.overId);
			return;
		}
		if (!d.willPlay) return;
		if (ref) {
			const res = beginDropTargeting(this.gs, this.me.playerId, d.inst, d.fromZone, ref);
			if (res.status !== 'invalid') return this.#apply(res);
		}
		await this.play(d.inst, d.fromZone);
	}

	/** What dragging one of your permanents would do right now. */
	permanentDrag(view: PermanentView): DragState['kind'] | null {
		if (view.controllerId !== this.me.playerId || this.targeting || this.prompt) return null;
		if (this.turn.isConfirmingAttackers && view.actableSummary.canAttackNow) return 'attack';
		if (this.#blocks.has(view.instanceId)) return 'block';
		return null;
	}
}
