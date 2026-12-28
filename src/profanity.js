// Strict Japanese & English profanity / obscene / violent word filter
// Shared logic (mirrored in public/index.html for instant client-side checks,
// and enforced authoritatively on Cloudflare Workers before any D1 write).

export const MAX_NAME_LENGTH = 3;

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/g;

// Convert Katakana (U+30A1..U+30F6) to Hiragana (U+3041..U+3096)
function katakanaToHiragana(str) {
  return str.replace(/[\u30A1-\u30F6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
}

// Collapse consecutive identical characters (e.g. "fuuuuck" -> "fuck", "ころろす" -> "ころす")
function collapseRepeats(str) {
  return str.replace(/(.)\1+/gu, '$1');
}

// Normalize leetspeak in Latin segments for obfuscated English profanity detection
function deLeet(str) {
  return str
    .replace(/0/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/[4@]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/7/g, 't')
    .replace(/8/g, 'b');
}

// Strip whitespace, punctuation, and prolonged sound marks used to evade filters
function stripSeparators(str) {
  return str.replace(/[\s\-_.,・･･。、!！?？~〜～ーｰ/\\|+*'"`^()[\]{}<>:;@#%&=$¥]/g, '');
}

// Normalize into multiple canonical representations for strict matching
function buildForms(raw) {
  const nfkc = raw.normalize('NFKC').replace(ZERO_WIDTH_RE, '').replace(CONTROL_RE, '');
  const lower = nfkc.toLowerCase();
  const hira = katakanaToHiragana(lower);
  const compact = stripSeparators(hira);
  const collapsed = collapseRepeats(compact);
  const leetCompact = stripSeparators(deLeet(hira));
  const leetCollapsed = collapseRepeats(leetCompact);
  const wordSpaced = hira.replace(/[^a-z0-9\u3040-\u309F\u4E00-\u9FFF]+/g, ' ').trim();
  const leetSpaced = deLeet(lower).replace(/[^a-z0-9\u3040-\u309F\u4E00-\u9FFF]+/g, ' ').trim();
  return {
    nfkc,
    hira,
    compact,
    collapsed,
    leetCompact,
    leetCollapsed,
    wordSpaced,
    leetSpaced,
  };
}

// --- Disallowed Word Lists ---
// Category 1: Obscene / Sexual (卑猥・わいせつ) — matched as substring on compact & collapsed forms
const OBSCENE_SUBSTRINGS = [
  // Japanese (Hiragana + Kanji)
  'ちんこ', 'ちんちん', 'ちんぽ', 'ちんぽこ', 'ちんげ', 'ちんぼ', 'ちんかす',
  'まんこ', 'おまんこ', 'まんげ', 'まんかす', 'まんじる',
  'きんたま', 'こうがん', '睾丸', '金玉', '陰嚢', 'いんのう',
  '陰茎', 'いんけい', '陰部', 'いんぶ', '性器', 'せいき',
  'せっくす', 'せくす', '性交', 'せいこう', 'せいし', '精子',
  '精液', 'せいえき', '射精', 'しゃせい', '勃起', 'ぼっき',
  'おなに', 'おなほ', 'しこしこ', 'ふぇら', 'いらま', 'くんに',
  'ぱいずり', 'おっぱい', '巨乳', 'きょにゅう', '乳首', 'ちくび', 'ちくひ',
  'あなる', 'アナル', 'ばいぶ', 'でぃるど', 'ろーたー', 'ろた',
  'ぽるの', 'えっち', 'へんたい', '変態', '卑猥', 'ひわい', '猥褻', 'わいせつ',
  '淫乱', 'いんらん', '淫行', 'いんこう', '淫語', 'いんご', '淫売', 'いんばい',
  '痴漢', 'ちかん', '強姦', 'ごうかん', 'れいぷ', 'レイプ', '輪姦', 'りんかん',
  '売春', 'ばいしゅん', '買春', 'かいしゅん', '援交', 'えんこう', '風俗', 'ふうぞく',
  'そーぷ', 'でりへる', 'ぴんさろ', 'らぶほ',
  'ろりこん', 'しょたこん', 'ぺど', '児童ポルノ',
  'やりまん', 'やりちん', 'なかだし', '中出', '顔射', 'がんしゃ', 'ぶっかけ',
  '生はめ', 'なまはめ', '潮吹', 'しおふき', '絶頂', 'ぜっちょう', '愛液', 'あいえき',
  '処女膜', '童貞', 'どうてい', '裸体', 'らたい', '全裸', 'ぜんら', 'ぬーど',
  'うんこ', 'うんち', 'くそたれ', 'くそがき', 'くそじじ', 'くそばば',
  // Romaji Japanese obscene
  'chinko', 'chinchin', 'chinpo', 'manko', 'omanko', 'kintama', 'oppai',
  'onani', 'onaho', 'shikoshiko', 'paizuri', 'bukkake', 'nakadashi', 'chikan',
  'hentai', 'ecchi', 'yariman', 'yarichin', 'sekkusu', 'fuzoku', 'reipu',
  // English obscene / sexual / severe slurs
  'fuck', 'fuk', 'fck', 'fuq', 'phuck', 'motherfuck', 'mofo',
  'shit', 'bullshit', 'bitch', 'cunt', 'twat', 'dick', 'cock', 'pussy',
  'penis', 'vagina', 'vulva', 'clit', 'dildo', 'vibrator',
  'boob', 'tits', 'titty', 'titties', 'nipple', 'nude', 'naked',
  'porn', 'porno', 'nsfw', 'blowjob', 'handjob', 'rimjob', 'footjob',
  'orgasm', 'horny', 'erection', 'ejaculat', 'semen', 'jizz', 'sperm',
  'whore', 'slut', 'skank', 'hooker', 'prostitut', 'incest', 'bestial',
  'rape', 'rapist', 'molest', 'pedophil', 'pedo', 'bdsm', 'fetish', 'milf',
  'asshole', 'arsehole', 'bastard', 'jackass', 'dumbass',
  'nigger', 'nigga', 'faggot', 'chink', 'spic', 'kike', 'retard',
];

// Category 2: Violence / Threats / Self-harm / Extremism (暴力・殺害・脅迫)
const VIOLENCE_SUBSTRINGS = [
  // Japanese (Hiragana + Kanji)
  'ころす', 'ころせ', 'ころし', '殺す', '殺せ', '殺し', '殺害', 'さつがい', '殺人', 'さつじん',
  'ぶっころ', 'ぶころ', '刺殺', 'しさつ', '絞殺', 'こうさつ', '毒殺', 'どくさつ',
  '銃殺', 'じゅうさつ', '撲殺', 'ぼくさつ', '殴殺', 'おうさつ', '惨殺', 'ざんさつ',
  '虐殺', 'ぎゃくさつ', '皆殺', 'みなごろ', 'めったざし', '切りつけ', 'きりつけ',
  'しね', '死ね', '氏ね', 'ﾀﾋね', 'たひね', '死んで', 'しんで', 'くたばれ', '消えろ', 'きえろ',
  '自殺', 'じさつ', '自害', 'じがい', '首吊', 'くびつり', 'りすか', '飛び降り',
  '暴力', 'ぼうりょく', '暴行', 'ぼうこう', '傷害', 'しょうがい', '虐待', 'ぎゃくたい',
  '拷問', 'ごうもん', '脅迫', 'きょうはく', '恐喝', 'きょうかつ', '強盗', 'ごうとう',
  '誘拐', 'ゆうかい', '拉致', 'らち', '監禁', 'かんきん', '放火', 'ほうか',
  '爆弾', 'ばくだん', '爆破', 'ばくは', 'てろりすと', 'てろ', 'テロ',
  'なぐりころ', 'けりころ', 'ぼこぼこ', 'めったうち', '血祭', 'ちまつり',
  'きちがい', '気狂', '気違', 'ごみくず',
  // Romaji Japanese violence
  'korosu', 'korose', 'koroshi', 'shineyo', 'jisatsu', 'bouryoku', 'bakudan', 'gomon',
  // English violence / hate / extremism / self-harm
  'kill', 'killer', 'murder', 'homicide', 'assassin', 'stab', 'shoot', 'shooter',
  'bomb', 'bomber', 'terror', 'terrorist', 'jihad', 'isis', 'alqaeda',
  'nazi', 'hitler', 'swastika', 'holocaust', 'genocide', 'massacre', 'slaughter',
  'suicide', 'behead', 'decapitat', 'torture', 'bloodbath', 'violent', 'violence',
  'assault', 'strangle', 'lynch', 'hangyou', 'drownyou', 'burnyou', 'shootup',
];

// Exact / standalone or boundary-sensitive short words (prevents false positives like "HERO", "CLASS", "XYZ")
const OBSCENE_EXACT_WORDS = [
  'sex', 'sexy', 'xxx', 'anal', 'anus', 'cum', 'fap', 'ass', 'tit', 'fag', 'hoe', 'erotic',
  'えろ', 'エロ', 'ちん', 'まん', 'くそ', 'クソ', '糞',
];

const VIOLENCE_EXACT_WORDS = [
  'kys', 'die', 'gun', 'gore', 'hang', 'rape', 'isis', 'kkk',
  'ころ', 'しぬ', '死ぬ', '殺', '爆', '血',
];

// Precompute normalized patterns
const OBSCENE_PATTERNS = OBSCENE_SUBSTRINGS.map((w) => {
  const n = stripSeparators(katakanaToHiragana(w.normalize('NFKC').toLowerCase()));
  return { norm: n, collapsed: collapseRepeats(n), isAscii: /^[a-z0-9]+$/.test(n) };
});

const VIOLENCE_PATTERNS = VIOLENCE_SUBSTRINGS.map((w) => {
  const n = stripSeparators(katakanaToHiragana(w.normalize('NFKC').toLowerCase()));
  return { norm: n, collapsed: collapseRepeats(n), isAscii: /^[a-z0-9]+$/.test(n) };
});

const OBSCENE_EXACT_SET = new Set(
  OBSCENE_EXACT_WORDS.map((w) => stripSeparators(katakanaToHiragana(w.normalize('NFKC').toLowerCase())))
);
const VIOLENCE_EXACT_SET = new Set(
  VIOLENCE_EXACT_WORDS.map((w) => stripSeparators(katakanaToHiragana(w.normalize('NFKC').toLowerCase())))
);

function matchesSubstringList(forms, patterns) {
  for (const p of patterns) {
    if (!p.norm) continue;
    const useCollapsed = p.collapsed.length >= 2;
    if (forms.compact.includes(p.norm) || (useCollapsed && forms.collapsed.includes(p.collapsed))) {
      return true;
    }
    if (p.isAscii && p.norm.length >= 4) {
      if (forms.leetCompact.includes(p.norm) || (useCollapsed && forms.leetCollapsed.includes(p.collapsed))) {
        return true;
      }
    }
  }
  return false;
}

function matchesExactList(forms, exactSet) {
  if (exactSet.has(forms.compact) || (forms.collapsed.length >= 2 && exactSet.has(forms.collapsed))) return true;
  if (exactSet.has(forms.leetCompact) || (forms.leetCollapsed.length >= 2 && exactSet.has(forms.leetCollapsed))) return true;

  const tokens = forms.wordSpaced ? forms.wordSpaced.split(' ') : [];
  for (const tok of tokens) {
    const col = collapseRepeats(tok);
    if (exactSet.has(tok) || (col.length >= 2 && exactSet.has(col))) return true;
  }
  const leetTokens = forms.leetSpaced ? forms.leetSpaced.split(' ') : [];
  for (const tok of leetTokens) {
    const col = collapseRepeats(tok);
    if (exactSet.has(tok) || (col.length >= 2 && exactSet.has(col))) return true;
  }
  return false;
}

/**
 * Sanitize and validate an arcade player name (1–3 English letters A–Z only).
 * Returns:
 *   { ok: true, name: string }
 *   { ok: false, reason: 'EMPTY' | 'TOO_LONG' | 'INVALID_CHARS' | 'INAPPROPRIATE_NAME', category?: 'obscene' | 'violence' }
 */
export function validatePlayerName(rawInput) {
  if (typeof rawInput !== 'string') {
    return { ok: false, reason: 'EMPTY' };
  }
  const cleaned = rawInput
    .replace(ZERO_WIDTH_RE, '')
    .replace(CONTROL_RE, '')
    .trim();

  const chars = Array.from(cleaned);
  if (chars.length === 0) {
    return { ok: false, reason: 'EMPTY' };
  }
  if (chars.length > MAX_NAME_LENGTH) {
    return { ok: false, reason: 'TOO_LONG' };
  }

  const forms = buildForms(cleaned);

  if (matchesSubstringList(forms, OBSCENE_PATTERNS) || matchesExactList(forms, OBSCENE_EXACT_SET)) {
    return { ok: false, reason: 'INAPPROPRIATE_NAME', category: 'obscene' };
  }
  if (matchesSubstringList(forms, VIOLENCE_PATTERNS) || matchesExactList(forms, VIOLENCE_EXACT_SET)) {
    return { ok: false, reason: 'INAPPROPRIATE_NAME', category: 'violence' };
  }

  if (!/^[A-Za-z]+$/.test(cleaned)) {
    return { ok: false, reason: 'INVALID_CHARS' };
  }

  return { ok: true, name: cleaned.toUpperCase() };
}
