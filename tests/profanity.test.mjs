import assert from 'node:assert/strict';
import { validatePlayerName } from '../src/profanity.js';

// 1. Safe alphabet-only names (1-3 letters A-Z, normalized to uppercase)
const safeNames = [
  ['KAZ', 'KAZ'],
  ['pro', 'PRO'],
  ['a', 'A'],
  ['XyZ', 'XYZ'],
  ['MAX', 'MAX'],
  ['FOX', 'FOX'],
  ['NEO', 'NEO'],
  ['ACE', 'ACE'],
  ['SKY', 'SKY'],
];

for (const [input, expected] of safeNames) {
  const res = validatePlayerName(input);
  assert.equal(res.ok, true, `Expected safe name "${input}" to pass, got: ${JSON.stringify(res)}`);
  assert.equal(res.name, expected, `Expected "${input}" to normalize to "${expected}", got "${res.name}"`);
}

// 2. Length / Empty validation (max 3 letters)
assert.equal(validatePlayerName('').reason, 'EMPTY');
assert.equal(validatePlayerName('   ').reason, 'EMPTY');
assert.equal(validatePlayerName('ABCD').reason, 'TOO_LONG');

// 3. Non-alphabet characters must be rejected with INVALID_CHARS
const nonAlphaNames = ['A1', '4D!', '123', 'さくら', 'ねこ', '星屑', 'ＡＢＣ', 'A-B', 'A_B'];
for (const name of nonAlphaNames) {
  const res = validatePlayerName(name);
  assert.equal(res.ok, false, `Expected non-alphabet name "${name}" to fail`);
  assert.equal(res.reason, 'INVALID_CHARS', `Expected INVALID_CHARS for "${name}", got: ${JSON.stringify(res)}`);
}

// 4. Disallowed 1-3 char obscene / violent words must still be rejected with INAPPROPRIATE_NAME
const badNames = [
  'sex',
  'SEX',
  'ass',
  'tit',
  'cum',
  'fap',
  'fuk',
  'fck',
  'xxx',
  'kys',
  'die',
  'gun',
  'kkk',
  'ちんこ',
  '殺す',
  '死ね',
];

for (const name of badNames) {
  const res = validatePlayerName(name);
  assert.equal(res.ok, false, `Expected disallowed name "${name}" to be rejected`);
  assert.equal(res.reason, 'INAPPROPRIATE_NAME', `Expected INAPPROPRIATE_NAME for "${name}", got: ${JSON.stringify(res)}`);
}

console.log(`All ${safeNames.length} A-Z names passed, ${nonAlphaNames.length} non-alphabet names rejected, and ${badNames.length} inappropriate names blocked!`);
