// GENERATED from packages/shared/src/member-code.js by scripts/vendor-core.mjs. Do not edit: change the source and run the script.
// The code a member signs in with, instead of an email and a password (supabase/migrations/*_member_codes.sql).
// "QT-7K2M-9XQ4-B3TC-VW8N": 16 characters of Crockford's base 32 (no I, L, O or U), 80 random bits, so it cannot be
// guessed. The same functions run in the browser (sign-in) and in the Edge Function member-codes (making the code).
// Supabase Auth knows the member by two hashes of the code; neither gives the code back, and it is stored nowhere.

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const PREFIX = "QT";
const LENGTH = 16;
/** Never receives mail: .internal is reserved for private use, so no such domain can exist on the internet. */
const DOMAIN = "member.quant-terminal.internal";

/** The 16 characters of what was typed or pasted, or null when it is not a code. Forgives case, spaces, dashes, O and I / L. */
export function normalizeCode(text) {
  let s = String(text ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (s.length === PREFIX.length + LENGTH && s.startsWith(PREFIX)) s = s.slice(PREFIX.length);
  s = s.replace(/O/g, "0").replace(/[IL]/g, "1");
  return s.length === LENGTH && [...s].every((c) => ALPHABET.includes(c)) ? s : null;
}

/** "QT-XXXX-XXXX-XXXX-XXXX" from the 16 characters. */
export const formatCode = (body) => [PREFIX, ...body.match(/.{4}/g)].join("-");

/** A new code. `random(n)`: n random bytes (the platform's secure generator unless a test passes its own). */
export function newCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  // 256 is a multiple of 32, so the low five bits of a byte are even over the alphabet
  return formatCode([...random(LENGTH)].map((b) => ALPHABET[b & 31]).join(""));
}

async function sha256Hex(text) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** What Supabase Auth is given for a code, or null when it is not a code. */
export async function codeLogin(text) {
  const body = normalizeCode(text);
  if (!body) return null;
  const [id, secret] = await Promise.all([sha256Hex(`qt-member-id:${body}`), sha256Hex(`qt-member-key:${body}`)]);
  // upper and lower case, a digit and a symbol, whatever password rule the project sets; under bcrypt's 72 bytes
  return { email: `${id.slice(0, 40)}@${DOMAIN}`, password: `Qt1-${secret}` };
}

/** "M-0042", the number that names a member to the admin and to the member. */
export const memberLabel = (no) => `M-${String(no).padStart(4, "0")}`;
