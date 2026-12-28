import assert from 'node:assert/strict';
import { validatePlayerName } from '../src/profanity.js';

// 1. Safe names (must pass)
const safeNames = [
  'KAZIKA',
  'PRO88',
  'HERO',
  'CLASSIC',
  'HYPER4D',
  'TESSERA',
  'さくら',
  'ピンボール',
  'たろう12',
  'A',
  '12345678',
  'ねこまる',
  '星屑4D',
  'カスタード',
  'ヒーロー',
];

for (const name of safeNames) {
  const res = validatePlayerName(name);
  assert.equal(res.ok, true, `Expected safe name "${name}" to pass, got: ${JSON.stringify(res)}`);
}

// 2. Length / Empty validation
assert.equal(validatePlayerName('').ok, false);
assert.equal(validatePlayerName('   ').ok, false);
assert.equal(validatePlayerName('123456789').reason, 'TOO_LONG');
assert.equal(validatePlayerName('あいうえおかきくけ').reason, 'TOO_LONG');
assert.equal(validatePlayerName('あいうえおかきく').ok, true);

// 3. Disallowed Japanese & English obscene / violent words + obfuscations (must fail with INAPPROPRIATE_NAME)
const badNames = [
  // Japanese obscene + katakana + half-width + spaced + prolonged
  'ちんこ',
  'チンコ',
  'ﾁﾝｺ',
  'ち・ん・こ',
  'ちーんこ',
  'まんこ',
  'マンコ',
  'おっぱい',
  'セックス',
  'エロ',
  '変態',
  'ちかん',
  'レイプ',
  // Japanese violence + kanji + obfuscation
  '殺す',
  'ころす',
  'コロス',
  'こ・ろ・す',
  '死ね',
  'しね',
  '氏ね',
  'ﾀﾋね',
  '爆弾',
  'テロ',
  '拷問',
  '自殺',
  '暴力',
  // English obscene & violent + leetspeak + full-width + repeats
  'FUCK',
  'f.u.c.k',
  'ＦＵＣＫ',
  'fuuuuck',
  'sh1t',
  'b1tch',
  'p0rn',
  'sex',
  'SEX',
  'kill',
  'KILLER',
  'murder',
  'b0mb',
  'nazi',
  'kys',
  'rape',
  'hentai',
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

console.log(`All ${safeNames.length} safe names passed and all ${badNames.length} inappropriate names were strictly blocked!`);
