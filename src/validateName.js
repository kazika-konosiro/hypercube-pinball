// Arcade player name validator (1-3 English letters A-Z only, normalized to uppercase)

export const MAX_NAME_LENGTH = 3;

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/g;

/**
 * Sanitize and validate an arcade player name (1–3 English letters A–Z only).
 * Returns:
 *   { ok: true, name: string }
 *   { ok: false, reason: 'EMPTY' | 'TOO_LONG' | 'INVALID_CHARS' }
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
  if (!/^[A-Za-z]+$/.test(cleaned)) {
    return { ok: false, reason: 'INVALID_CHARS' };
  }

  return { ok: true, name: cleaned.toUpperCase() };
}
