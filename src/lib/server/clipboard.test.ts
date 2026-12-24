import test from 'node:test';
import assert from 'node:assert/strict';
import { readClipboard, waitForClipboard, writeClipboard } from './clipboard.ts';
import { createSqliteD1 } from './sqliteD1.ts';

test('the shared clipboard: a waiting device hears about new text at once', async () => {
	const db = createSqliteD1(':memory:', { migrate: ['drive'] });
	assert.deepEqual(await readClipboard(db), { text: '', source: '', updated_at: 0 });
	await writeClipboard(db, 'one', 'web', 100);
	assert.equal((await waitForClipboard(db, 50)).text, 'one', 'already newer');
	const news = waitForClipboard(db, 100, undefined, 5000);
	await writeClipboard(db, 'two "quoted" ✓', 'web', 200);
	assert.deepEqual(await news, { text: 'two "quoted" ✓', source: 'web', updated_at: 200 });
	assert.equal((await waitForClipboard(db, 200, undefined, 10)).updated_at, 200, 'nothing new in time');
	const left = new AbortController();
	const gone = waitForClipboard(db, 200, left.signal, 60_000);
	left.abort();
	assert.equal((await gone).updated_at, 200);
	db.close();
});
