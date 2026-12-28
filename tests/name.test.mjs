import assert from 'node:assert/strict';
import { validatePlayerName } from '../src/validateName.js';

// 1. Valid 1-3 English letters (A-Z), auto-uppercased
const validNames = [
  ['KAZ', 'KAZ'],
  ['pro', 'PRO'],
  ['a', 'A'],
  ['XyZ', 'XYZ'],
  ['MAX', 'MAX'],
  ['NEO', 'NEO'],
  ['ACE', 'ACE'],
];

for (const [input, expected] of validNames) {
  const res = validatePlayerName(input);
  assert.equal(res.ok, true, `Expected "${input}" to pass, got: ${JSON.stringify(res)}`);
  assert.equal(res.name, expected);
}

// 2. Empty & length validation
assert.equal(validatePlayerName('').reason, 'EMPTY');
assert.equal(validatePlayerName('   ').reason, 'EMPTY');
assert.equal(validatePlayerName('ABCD').reason, 'TOO_LONG');

// 3. Non-alphabet characters rejected with INVALID_CHARS
const invalidNames = ['A1', '4D!', '123', 'さくら', '星屑', 'ＡＢＣ', 'A-B'];
for (const name of invalidNames) {
  const res = validatePlayerName(name);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'INVALID_CHARS');
}

console.log(`All ${validNames.length} A-Z names passed and ${invalidNames.length} non-alphabet names were rejected!`);
