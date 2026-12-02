import assert from 'node:assert/strict';
import { setupShrink } from '../lib/setup-guard.js';

assert.deepEqual(setupShrink(null, { unirStops: [] }), []);
assert.deepEqual(setupShrink({ unirStops: ['a', 'b', 'c'] }, { unirStops: ['a'] }), ['paradas da UNIR: cofre 3, aparelho 1']);
assert.deepEqual(setupShrink({ stopNames: { a: 'x' } }, {}), ['apelidos de paradas: cofre 1, aparelho 0']);
assert.deepEqual(setupShrink({ unirStops: ['a'] }, { unirStops: ['a', 'b'] }), []);
console.log('setup-guard ok');
