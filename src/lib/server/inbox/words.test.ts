import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tellingWords } from './words.ts';

test('a recording is named after what it’s about, not how it starts', () => {
	for (const [said, name] of [
		['So, um, okay, I need to ask about the readout noise in the second cavity, because the numbers don’t match.', 'Ask about the readout noise'],
		['Note to self, buy a new SMA cable for the lab.', 'Buy a new SMA cable for the lab'],
		["Okay so this is lecture twelve of EECS 598 and today we're going to talk about squeezed light.", 'Lecture twelve of EECS 598'],
		['Hey, can you remind me to email Dr. Smith about the thesis draft?', 'Email Dr Smith about the thesis draft'],
		['Idea. What if we used the ring resonator as a filter instead of the grating?', 'What if we used the ring resonator'],
		["I was just thinking about the light theme. It's too yellow.", 'Light theme'],
		['Uh, hmm, let me think. Well, right. The pump laser drifts by 3:30 every day.', 'Pump laser drifts by 3.30 every day'],
		['[BLANK_AUDIO] (door closes) Problem set four is due on Friday.', 'Problem set four is due on Friday'],
		['Don’t forget to water the plants', 'Water the plants'],
		['No signal on channel two after the restart.', 'No signal on channel two after the restart'],
		['So far the numbers look fine.', 'So far the numbers look fine'],
		['What does AC/DC mean: "both"?', 'What does AC DC mean both']
	])
		assert.equal(tellingWords(said), name, said);
});

test('nothing telling, no name', () => {
	for (const said of ['', '   ', 'Thank you.', 'Thanks for watching!', 'You', 'Um. Uh. So, okay.', '[Music]', '♪ ♪', 'Testing, testing, one, two, three.', 'Okay. Bye.', 'Hello?']) assert.equal(tellingWords(said), '', said);
});

test('one word when that’s all there is', () => {
	assert.equal(tellingWords('Groceries.'), 'Groceries');
	assert.equal(tellingWords('Uh, homework. Thank you.'), 'Homework');
});

test('long, foreign or odd speech still fits in a name', () => {
	const long = tellingWords('Electroencephalographically measured characteristics notwithstanding internationalization considerations everywhere else today');
	assert.ok(long.length <= 60 && long.length > 20, long);
	assert.equal(tellingWords('Ich muss noch die Folien für Montag fertig machen und drucken.'), 'Ich muss noch die Folien für Montag fertig');
	assert.equal(tellingWords(`${'と'.repeat(300)}。`), '', 'no spaces, no first words: it keeps the name it has');
	assert.equal(tellingWords('../../etc/passwd is not a password file.\nReally.'), 'Etc passwd is not a password file');
});
