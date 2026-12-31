import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonTree, type JsonNode } from './jsonTree.ts';

const show = (n: JsonNode): unknown => (n.kind === 'object' || n.kind === 'array' ? n.children.map((c) => (c.key === undefined ? show(c) : [c.key, show(c)])) : n.raw);

test('values stay as the file writes them, in its order', () => {
	const t = jsonTree('{"b": 12345678901234567890, "1": [true, null, -1.50], "b": {"x\\"y": "a, {b}: \\\\"}, "e": [], "o": {}}');
	assert.deepEqual(show(t!), [['b', '12345678901234567890'], ['1', ['true', 'null', '-1.50']], ['b', [['x\\"y', '"a, {b}: \\\\"']]], ['e', []], ['o', []]]);
});

test('a plain value is a tree of one', () => {
	assert.deepEqual(jsonTree(' "hi" \n'), { kind: 'string', raw: '"hi"', children: [] });
});

test('what isn’t JSON is no tree', () => {
	for (const bad of ['{"a": 1', '// note\n{}', '{a: 1}', '']) assert.equal(jsonTree(bad), null, bad);
	assert.equal(jsonTree('['.repeat(200_000) + ']'.repeat(200_000)), null);
});
