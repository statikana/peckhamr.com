import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PRECON_DECKS } from '../precons.ts';
import { DEFAULT_LOBBY_RULES, type LobbyRulesConfig, type LobbySeat, type MagicDeck, type MagicLobby } from '../types.ts';
import {
	copiesInDeck,
	countListCards,
	cssUrl,
	deckBlurb,
	groupCards,
	houseRules,
	manaCurve,
	pickDeck,
	RULE_ROWS,
	rulePatch,
	ruleValue,
	startBlocker,
	type GroupBy
} from './lobbyView.ts';

const seat = (over: Partial<LobbySeat> = {}): LobbySeat => ({
	seatIndex: 0, userId: null, username: '', avatarUrl: '', isBot: false, deckId: null, deckName: '', commanderNames: [],
	commanderArtUrl: '', colorIdentity: [], isDeckLegal: true, ready: false, lastHeartbeat: 0, ...over
});
const lobby = (seats: LobbySeat[], rules: Partial<LobbyRulesConfig> = {}): MagicLobby => ({
	code: 'ABC123', name: 'Game', hostUserId: 'u1', status: 'waiting', isPrivate: true, rules: { ...DEFAULT_LOBBY_RULES, ...rules },
	seats, gameState: null, version: 1, createdAt: 0, updatedAt: 0
});

describe('house rules', () => {
	test('standard rules show nothing, changed ones show a chip each', () => {
		assert.deepEqual(houseRules(DEFAULT_LOBBY_RULES), []);
		assert.deepEqual(houseRules({ ...DEFAULT_LOBBY_RULES, startingLife: 30, turnTimerSeconds: 0 }), ['30 life', 'No timer']);
	});
	test('lobbies saved before a rule existed count as standard', () => {
		const old = { ...DEFAULT_LOBBY_RULES };
		delete old.botSpeed;
		delete old.allowUnsupportedCards;
		assert.deepEqual(houseRules(old), []);
	});
	test('every option survives the trip through a select', () => {
		for (const row of RULE_ROWS) {
			assert.equal(row.options[0].value, String(DEFAULT_LOBBY_RULES[row.key]), `${row.key} lists the standard value first`);
			for (const o of row.options) {
				const next = { ...DEFAULT_LOBBY_RULES, ...rulePatch(row.key, o.value) };
				assert.equal(typeof next[row.key], typeof DEFAULT_LOBBY_RULES[row.key]);
				assert.equal(ruleValue(next, row.key), o.value);
			}
		}
	});
});

describe('starting', () => {
	const me = seat({ userId: 'u1', username: 'Ann' });
	test('needs two players', () => {
		assert.match(startBlocker(lobby([me, seat()])), /Invite someone/);
		assert.equal(startBlocker(lobby([me, seat({ isBot: true })])), '');
	});
	test('an illegal deck blocks only under strict rules', () => {
		const seats = [seat({ userId: 'u1', username: 'Ann', isDeckLegal: false }), seat({ isBot: true })];
		assert.match(startBlocker(lobby(seats)), /Ann's deck/);
		assert.equal(startBlocker(lobby(seats, { deckValidationMode: 'rule0_relaxed' })), '');
	});
});

describe('decks', () => {
	const [first, second] = PRECON_DECKS;
	test('brings the last deck picked, else the first playable one', () => {
		const broken = { ...first, id: 'broken', isLegal: false } as MagicDeck;
		assert.equal(pickDeck(second.id, [], PRECON_DECKS)?.id, second.id);
		assert.equal(pickDeck('gone', [broken], PRECON_DECKS)?.id, first.id);
		assert.equal(pickDeck('broken', [broken], PRECON_DECKS)?.id, 'broken');
		assert.equal(pickDeck('', [], []), null);
	});
	test('grouping keeps every card, whichever way it is grouped', () => {
		const total = first.cards.reduce((n, e) => n + e.quantity, 0);
		for (const by of ['type', 'cost', 'colour', 'name'] as GroupBy[]) {
			const groups = groupCards(first.cards, by);
			assert.equal(groups.reduce((n, g) => n + g.count, 0), total, by);
			assert.equal(new Set(groups.map((g) => g.name)).size, groups.length);
		}
		assert.equal(groupCards(first.cards, 'type').at(-1)?.name, 'Lands');
	});
	test('the curve counts spells, not lands', () => {
		const lands = groupCards(first.cards, 'type').find((g) => g.name === 'Lands')!.count;
		assert.equal(manaCurve(first).reduce((a, b) => a + b, 0), first.cardCount - lands);
	});
	test('counts copies in the main deck and the command zone', () => {
		assert.equal(copiesInDeck(first, first.commanders[0].name.toUpperCase()), 1);
		assert.equal(copiesInDeck(first, 'No Such Card'), 0);
	});
	test('blurbs drop markup, links and stock text', () => {
		assert.equal(deckBlurb('{"ops":[]}'), '');
		assert.equal(deckBlurb('Archidekt precon #20701889 led by Brago, King Eternal.'), '');
		assert.equal(deckBlurb('Deck tech: https://www.youtube.com/watch?v=abc'), '');
		assert.equal(deckBlurb('Built around [[Terra, Herald of Hope]].'), 'Built around Terra, Herald of Hope.');
		assert.ok(deckBlurb('word '.repeat(90)).length < 175);
	});
	test('counts a pasted list, skipping headers and comments', () => {
		assert.equal(countListCards('Commander:\n1 Sol Ring\n\nDeck\n// ramp\n14 Forest\n2x Island\nCommand Tower'), 18);
	});
	test('picture links cannot break out of CSS', () => {
		assert.equal(cssUrl(undefined), 'none');
		assert.equal(cssUrl('https://x/a.jpg"); color: red'), 'url("https://x/a.jpg%22); color: red")');
	});
});
