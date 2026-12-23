/** Everything the Magic page knows and every call it makes. Screens only draw this and call its methods. */
import { appUrl } from '../../apps.ts';
import {
	DEFAULT_LOBBY_RULES,
	type GameActionPayload,
	type LobbyRulesConfig,
	type MagicChatMessage,
	type MagicDeck,
	type MagicLobby,
	type MagicUser,
	type ScryfallCard
} from '../types.ts';
import { pickDeck } from './lobbyView.ts';

export interface LobbySummary {
	code: string;
	name: string;
	status: MagicLobby['status'];
	hostUserId: string;
	playerCount: number;
	maxPlayers: number;
	updatedAt: number;
}

export interface CardUpdate {
	cardName: string;
	operation: 'set_qty' | 'remove' | 'promote_commander' | 'demote_commander';
	quantity?: number;
	fromCommander?: boolean;
}

const SESSION_KEY = 'magic_session_token';
const INVITE_KEY = 'magic-invite';
const DECK_KEY = 'magic-last-deck';

function read(store: 'localStorage' | 'sessionStorage', key: string): string {
	try {
		return window[store].getItem(key) ?? '';
	} catch {
		return '';
	}
}
function write(store: 'localStorage' | 'sessionStorage', key: string, value: string): void {
	try {
		if (value) window[store].setItem(key, value);
		else window[store].removeItem(key);
	} catch {}
}

export class MagicClient {
	user = $state.raw<MagicUser | null>(null);
	loading = $state(true);
	/** Name of the slow thing going on, so its button can say so and nothing is sent twice. */
	busy = $state('');
	error = $state('');
	notice = $state('');
	invite = $state('');

	tab = $state<'play' | 'decks'>('play');
	decks = $state.raw<MagicDeck[]>([]);
	starters = $state.raw<MagicDeck[]>([]);
	/** The deck open on the decks screen. */
	openDeck = $state.raw<MagicDeck | null>(null);
	#favourite = $state('');
	readonly deck = $derived(pickDeck(this.#favourite, this.decks, this.starters));

	games = $state.raw<LobbySummary[]>([]);
	// Raw, not deep: the lobby is always replaced whole, and the table runs engine code over
	// gameState, which is far slower through deep reactive proxies.
	lobby = $state.raw<MagicLobby | null>(null);
	chat = $state.raw<MagicChatMessage[]>([]);
	atTable = $state(false);

	readonly isGuest = $derived(this.user?.provider === 'guest');
	readonly isHost = $derived(Boolean(this.user && this.lobby?.hostUserId === this.user.id));

	#deckEdits = 0;
	#token = '';
	#acting = $state(false);
	#advancing = $state(false);
	#clockOffset = 0;
	#minDelay = 0;
	#noticeTimer: ReturnType<typeof setTimeout> | undefined;

	constructor() {
		$effect(() => this.#scheduleBots());
	}

	say(text: string): void {
		this.notice = text;
		clearTimeout(this.#noticeTimer);
		this.#noticeTimer = setTimeout(() => (this.notice = ''), 4000);
	}

	async #fetch(path: string, body?: Record<string, unknown>): Promise<any> {
		const headers: Record<string, string> = { 'Content-Type': 'application/json' };
		if (this.#token) headers['X-Magic-Session'] = this.#token;
		try {
			const res = await fetch(appUrl('magic', path), {
				headers,
				cache: 'no-store',
				...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
			});
			const text = await res.text();
			try {
				const data = JSON.parse(text);
				if (typeof data?.serverNow === 'number') this.#clockOffset = data.serverNow - Date.now();
				return data;
			} catch {
				return { ok: false, error: `The server didn't answer properly (${res.status}). Try again.` };
			}
		} catch {
			return { ok: false, error: "Can't reach the server. Check your connection and try again." };
		}
	}

	async #whileBusy<T>(name: string, run: () => Promise<T>): Promise<T | undefined> {
		if (this.busy) return undefined;
		this.busy = name;
		this.error = '';
		try {
			return await run();
		} finally {
			this.busy = '';
		}
	}

	#setToken(token: string): void {
		this.#token = token;
		write('sessionStorage', SESSION_KEY, token);
	}

	// ---- start and accounts ----

	/** Loads who's here; follows an invite in the link. Returns a stop function. */
	start(params: URLSearchParams): () => void {
		void this.#load(params);
		const timer = setInterval(() => void this.#poll(), 1200);
		return () => {
			clearInterval(timer);
			clearTimeout(this.#noticeTimer);
		};
	}

	async #load(params: URLSearchParams): Promise<void> {
		this.#favourite = read('localStorage', DECK_KEY);
		const fresh = params.get('session_token');
		if (fresh) this.#setToken(fresh);
		else this.#token = read('sessionStorage', SESSION_KEY);

		// An invite survives the trip through Google or GitHub sign-in.
		this.invite = (params.get('join') || read('sessionStorage', INVITE_KEY)).trim().toUpperCase();
		write('sessionStorage', INVITE_KEY, '');

		const setup = params.get('oauth_setup');
		if (setup) this.error = `Signing in with ${setup === 'github' ? 'GitHub' : 'Google'} isn't set up on this server.`;

		const me = await this.#fetch('/api/auth?action=me');
		if (me.ok) this.user = me.user;
		else this.error = me.error;
		if (this.user) await this.#afterSignIn();
		this.loading = false;
	}

	async #afterSignIn(): Promise<void> {
		await Promise.all([this.loadDecks(), this.loadGames()]);
		if (this.invite) await this.join(this.invite);
	}

	async loadDecks(): Promise<void> {
		const edits = this.#deckEdits;
		const data = await this.#fetch('/api/decks');
		if (!data.ok) return;
		// An edit made while this was loading has already brought a newer list.
		if (edits === this.#deckEdits) this.decks = data.decks ?? [];
		this.starters = data.precons ?? [];
	}

	async loadGames(): Promise<void> {
		const data = await this.#fetch('/api/lobby');
		if (data.ok) this.games = data.myLobbies ?? [];
	}

	/** Call right before leaving for Google or GitHub. */
	rememberInvite(): void {
		write('sessionStorage', INVITE_KEY, this.invite);
	}

	/** With a code: straight into that game. Without: just look around. */
	async enterAsGuest(name: string, code: string): Promise<void> {
		const username = name.trim().slice(0, 32);
		const invite = code.trim().toUpperCase();
		if (!username) {
			this.error = 'Enter a name first.';
			return;
		}
		await this.#whileBusy('guest', async () => {
			const data = invite
				? await this.#fetch('/api/lobby', { action: 'join', code: invite, guestName: username })
				: await this.#fetch('/api/auth', { action: 'guest_login', username });
			if (data.user) {
				this.user = data.user;
				if (data.token) this.#setToken(data.token);
				await Promise.all([this.loadDecks(), this.loadGames()]);
			}
			if (!data.ok) {
				this.error = data.error || "That didn't work. Try again.";
			} else if (data.lobby) {
				this.#enter(data);
				await this.#bringDeck();
			}
		});
	}

	/** Test accounts; the server only allows this on localhost. */
	async devLogin(username: string): Promise<void> {
		await this.#whileBusy('dev', async () => {
			const data = await this.#fetch('/api/auth', { action: 'dev_login', username });
			if (!data.ok || !data.user) {
				this.error = data.error || 'Sign-in failed.';
				return;
			}
			this.user = data.user;
			this.#setToken(data.token || '');
		});
		if (this.user) await this.#afterSignIn();
	}

	async signOut(): Promise<void> {
		await this.#whileBusy('signout', async () => {
			// Frees the seat. A running game is kept for people who can sign back in to it.
			if (this.lobby && (this.isGuest || this.lobby.status === 'waiting')) {
				await this.#fetch('/api/lobby', { action: 'leave', code: this.lobby.code });
			}
			await this.#fetch('/api/auth', { action: 'logout' });
			this.#setToken('');
			this.user = null;
			this.lobby = null;
			this.openDeck = null;
			this.atTable = false;
			this.games = [];
			this.#setDecks([]);
			this.tab = 'play';
			this.invite = '';
		});
	}

	// ---- games ----

	#enter(data: { lobby: MagicLobby; chat?: MagicChatMessage[] }): void {
		this.lobby = data.lobby;
		this.chat = data.chat ?? [];
		this.invite = '';
		if (data.lobby.status === 'active' && data.lobby.gameState) this.atTable = true;
	}

	/** Runs a lobby action and takes over the lobby it returns. */
	async #lobbyAction(action: string, extra: Record<string, unknown> = {}): Promise<boolean> {
		const code = this.lobby?.code;
		if (!code) return false;
		const data = await this.#fetch('/api/lobby', { action, code, ...extra });
		if (this.lobby?.code !== code) return false;
		if (!data.ok) {
			this.error = data.error || "That didn't work. Try again.";
			return false;
		}
		// A poll may already have brought something newer.
		if (data.lobby && data.lobby.version >= (this.lobby.version || 0)) this.lobby = data.lobby;
		if (data.chat) this.chat = data.chat;
		return true;
	}

	/** Swaps the seat's stock deck for the one picked on the play screen. */
	async #bringDeck(): Promise<void> {
		const deck = this.deck;
		const seat = this.lobby?.seats.find((s) => s.userId === this.user?.id);
		if (!deck || !seat || this.lobby?.status !== 'waiting' || seat.deckId === deck.id) return;
		if (!deck.isLegal && this.lobby.rules.deckValidationMode === 'strict_commander') return;
		await this.#lobbyAction('select_deck', { deckId: deck.id });
	}

	async newGame(withBots: boolean): Promise<void> {
		await this.#whileBusy(withBots ? 'bots' : 'friends', async () => {
			const relaxed = this.deck !== null && !this.deck.isLegal;
			const data = await this.#fetch('/api/lobby', {
				action: 'create',
				name: `${this.user?.username}'s game`,
				rules: { ...DEFAULT_LOBBY_RULES, ...(relaxed ? { deckValidationMode: 'rule0_relaxed' } : {}) }
			});
			if (!data.ok || !data.lobby) {
				this.error = data.error || "Couldn't set up the game. Try again.";
				return;
			}
			this.#enter(data);
			this.tab = 'play';
			await this.#bringDeck();
			if (withBots) {
				// One at a time: each call saves the whole lobby.
				for (const seat of data.lobby.seats.slice(1)) {
					if (!(await this.#lobbyAction('add_bot', { seatIndex: seat.seatIndex }))) break;
				}
			}
			if (relaxed) this.say("Any deck is allowed in this game, because yours isn't Commander legal yet.");
		});
	}

	async join(code: string): Promise<void> {
		const wanted = code.trim().toUpperCase();
		if (!wanted) return;
		await this.#whileBusy('join', async () => {
			const data = await this.#fetch('/api/lobby', { action: 'join', code: wanted });
			this.invite = '';
			if (!data.ok || !data.lobby) {
				this.error = data.error || "Couldn't join that game.";
				return;
			}
			const already = this.games.some((g) => g.code === wanted);
			this.#enter(data);
			if (!already) await this.#bringDeck();
		});
	}

	/** Back to the play screen without giving up the seat. */
	closeRoom(): void {
		this.lobby = null;
		this.atTable = false;
		this.chat = [];
		void this.loadGames();
	}

	/** Gives up the seat. In a running game that concedes. */
	async leave(code: string): Promise<void> {
		await this.#whileBusy('leave', async () => {
			const data = await this.#fetch('/api/lobby', { action: 'leave', code });
			if (!data.ok) {
				this.error = data.error || "Couldn't leave that game.";
			} else if (this.lobby?.code === code) {
				this.lobby = null;
				this.atTable = false;
				this.chat = [];
			}
			await this.loadGames();
		});
	}

	addBot = (seatIndex: number) => this.#whileBusy(`seat${seatIndex}`, () => this.#lobbyAction('add_bot', { seatIndex }));
	removeBot = (seatIndex: number) => this.#whileBusy(`seat${seatIndex}`, () => this.#lobbyAction('remove_bot', { seatIndex }));
	makeHost = (targetUserId: string) => this.#whileBusy('host', () => this.#lobbyAction('transfer_host', { targetUserId }));
	setRules = (patch: Partial<LobbyRulesConfig>) =>
		this.#whileBusy('rules', () => this.#lobbyAction('update_rules', { rules: { ...this.lobby?.rules, ...patch } }));

	async startGame(): Promise<void> {
		await this.#whileBusy('start', async () => {
			if (await this.#lobbyAction('start_game')) this.atTable = true;
		});
	}

	/** Picks the deck to play. In a waiting room it changes the seat's deck too. */
	async chooseDeck(deck: MagicDeck): Promise<boolean> {
		if (this.lobby?.status === 'waiting') {
			const ok = await this.#whileBusy('deck', () => this.#lobbyAction('select_deck', { deckId: deck.id }));
			if (!ok) return false;
		}
		this.#favourite = deck.id;
		write('localStorage', DECK_KEY, deck.id);
		return true;
	}

	async sendChat(message: string, kind: 'chat' | 'emote' = 'chat'): Promise<void> {
		if (message.trim()) await this.#lobbyAction('chat', { message, kind });
	}

	async copyInvite(): Promise<void> {
		if (!this.lobby) return;
		const link = new URL(appUrl('magic', `/?join=${this.lobby.code}`), window.location.origin).toString();
		try {
			await navigator.clipboard.writeText(link);
			this.say('Invite link copied');
		} catch {
			this.say(`Share this code: ${this.lobby.code}`);
		}
	}

	async gameAction(gameAction: GameActionPayload): Promise<void> {
		const code = this.lobby?.code;
		if (!code) return;
		this.error = '';
		this.#acting = true;
		try {
			const data = await this.#fetch('/api/lobby', { action: 'game_action', code, gameAction });
			if (this.lobby?.code !== code) return;
			if (data.ok && data.lobby) {
				this.lobby = data.lobby;
				this.chat = data.chat ?? [];
			} else if (data.error) {
				this.error = data.error;
			}
		} finally {
			this.#acting = false;
		}
	}

	async #poll(): Promise<void> {
		if (!this.lobby || !this.user || this.#acting) return;
		const code = this.lobby.code;
		const data = await this.#fetch(`/api/lobby?code=${encodeURIComponent(code)}`);
		if (this.#acting || this.lobby?.code !== code || !data.ok || !data.lobby) return;
		const next: MagicLobby = data.lobby;
		// Same version means same content: replacing it would re-render the whole table every poll.
		if (next.version > (this.lobby.version || 0)) {
			const starting = this.lobby.status === 'waiting' && next.status === 'active';
			this.lobby = next;
			if (starting && next.gameState) this.atTable = true;
		}
		const chat: MagicChatMessage[] = data.chat ?? [];
		if (chat.length !== this.chat.length || chat.at(-1)?.id !== this.chat.at(-1)?.id) this.chat = chat;
	}

	/** Bots move when a client asks after their pause; this asks at the right moment. */
	#scheduleBots(): (() => void) | undefined {
		const lobby = this.lobby;
		if (!lobby || !this.user || this.#advancing || this.#acting) return;
		if (lobby.status !== 'active' || lobby.gameState?.status !== 'active' || lobby.botResumeAt == null) return;
		const wait = Math.max(Math.max(0, lobby.botResumeAt - (Date.now() + this.#clockOffset)) + 50, this.#minDelay);
		this.#minDelay = 0;
		const timer = setTimeout(() => void this.#advanceBots(lobby.code, lobby.version), wait);
		return () => clearTimeout(timer);
	}

	async #advanceBots(code: string, version: number): Promise<void> {
		if (this.#advancing || this.#acting || this.lobby?.code !== code || this.lobby.version !== version) return;
		this.#advancing = true;
		try {
			const data = await this.#fetch('/api/lobby', { action: 'advance_bots', code, version });
			if (this.lobby?.code !== code) return;
			if (!data.ok || !data.lobby) {
				this.#minDelay = 600;
				return;
			}
			const next: MagicLobby = data.lobby;
			if (next.version > (this.lobby.version || 0)) {
				this.lobby = next;
				this.chat = data.chat ?? this.chat;
			} else if (typeof data.retryAt === 'number' && next.version === version) {
				this.#minDelay = Math.max(50, data.retryAt - (Date.now() + this.#clockOffset) + 50);
			} else if (next.botResumeAt == null && this.lobby.botResumeAt != null) {
				this.lobby = next;
			} else if (next.version === version && next.botResumeAt != null) {
				this.#minDelay = 250;
			}
		} finally {
			this.#advancing = false;
		}
	}

	// ---- decks ----

	#setDecks(decks: MagicDeck[] | undefined): void {
		this.#deckEdits += 1;
		if (decks) this.decks = decks;
	}

	async importDeck(name: string, commanderName: string, decklist: string): Promise<string> {
		const result = await this.#whileBusy('import', async () => {
			const data = await this.#fetch('/api/decks', { action: 'import', name: name.trim() || 'My deck', commanderName, decklist });
			if (!data.ok) return data.error || "Couldn't read that list.";
			this.#setDecks(data.decks);
			this.openDeck = data.deck;
			this.say(`Saved "${data.deck.name}"`);
			return '';
		});
		return result ?? 'Still working on the last thing. Try again in a moment.';
	}

	async copyStarter(deck: MagicDeck): Promise<void> {
		await this.#whileBusy('copy', async () => {
			const data = await this.#fetch('/api/decks', { action: 'clone_precon', preconId: deck.id });
			if (!data.ok) {
				this.error = data.error || "Couldn't copy that deck.";
				return;
			}
			this.#setDecks(data.decks);
			this.openDeck = data.deck;
			this.say('Copied. This one is yours to change.');
		});
	}

	async deleteDeck(deck: MagicDeck): Promise<void> {
		await this.#whileBusy('delete', async () => {
			const data = await this.#fetch('/api/decks', { action: 'delete', deckId: deck.id });
			if (!data.ok) {
				this.error = data.error || "Couldn't delete that deck.";
				return;
			}
			this.#setDecks(data.decks);
			this.openDeck = null;
			this.say(`Deleted "${deck.name}"`);
		});
	}

	#takeDeck(data: any): boolean {
		if (!data.ok || !data.deck) {
			this.error = data.error || "Couldn't change the deck.";
			return false;
		}
		this.#setDecks(data.decks);
		if (this.openDeck?.id === data.deck.id) this.openDeck = data.deck;
		return true;
	}

	async updateCard(deck: MagicDeck, update: CardUpdate): Promise<boolean> {
		return (
			(await this.#whileBusy('card', async () =>
				this.#takeDeck(await this.#fetch('/api/decks', { action: 'update_card', deckId: deck.id, ...update }))
			)) ?? false
		);
	}

	async addCard(deck: MagicDeck, card: ScryfallCard, asCommander = false): Promise<boolean> {
		return (
			(await this.#whileBusy('card', async () =>
				this.#takeDeck(
					await this.#fetch('/api/decks', { action: 'add_card', deckId: deck.id, card, cardName: card.name, quantity: 1, asCommander })
				)
			)) ?? false
		);
	}

	async searchCards(query: string): Promise<{ cards: ScryfallCard[]; error: string }> {
		const data = await this.#fetch('/api/decks', { action: 'search_scryfall', query });
		return { cards: data.results ?? [], error: data.ok ? '' : data.error || "Couldn't search right now." };
	}
}
