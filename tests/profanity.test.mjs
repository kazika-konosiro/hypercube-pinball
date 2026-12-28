import assert from 'node:assert/strict';
import { validatePlayerName } from '../src/profanity.js';

// 1. Safe names (1-3 chars, must pass)
const safeNames = [
  'KAZ',
  'PRO',
  'A1',
  '4D!',
  'さくら',
  'ねこ',
  '星屑',
  'A',
  '123',
  'あいう',
  'XYZ',
];

for (const name of safeNames) {
  const res = validatePlayerName(name);
  assert.equal(res.ok, true, `Expected safe name "${name}" to pass, got: ${JSON.stringify(res)}`);
}

// 2. Length / Empty validation (max 3 chars)
assert.equal(validatePlayerName('').ok, false);
assert.equal(validatePlayerName('   ').ok, false);
assert.equal(validatePlayerName('ABCD').reason, 'TOO_LONG');
assert.equal(validatePlayerName('あいうえ').reason, 'TOO_LONG');
assert.equal(validatePlayerName('あいう').ok, true);

// 3. Disallowed 1-3 char Japanese & English obscene / violent words + obfuscations (must fail with INAPPROPRIATE_NAME)
const badNames = [
  'ちんこ',
  'チンコ',
  'ﾁﾝｺ',
  'まんこ',
  'マンコ',
  'エロ',
  'えろ',
  '変態',
  '痴漢',
  'くそ',
  'クソ',
  '糞',
  '殺す',
  'ころす',
  'コロス',
  '死ね',
  'しね',
  '氏ね',
  '爆弾',
  'テロ',
  '拷問',
  '自殺',
  '暴力',
  'sex',
  'SEX',
  'ass',
  'tit',
  'cum',
  'fap',
  'fuk',
  'fck',
  'kys',
  'die',
  'gun',
  'kkk',
  'ＳＥＸ',
];

for (const name of badNames) {
  const res = validatePlayerName(name);
  assert.equal(
    res.ok,
    false,
    `Expected disallowed name "${name}" to be rejected`
  );
  assert.equal(
    res.reason,
    'INAPPROPRIATE_NAME',
    `Expected INAPPROPRIATE_NAME for "${name}", got: ${JSON.stringify(res)}`
  );
}

console.log(`All ${safeNames.length} safe 3-char names passed and all ${badNames.length} inappropriate names were strictly blocked!`);
