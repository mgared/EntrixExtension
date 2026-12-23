// The carriers, in one place.
//
// The walk records a carrier per package, so the audit can say "this row says
// Amazon but the box is FedEx" instead of only counting. Five named carriers
// cover almost everything that arrives; the sixth is the honest escape hatch.
//
// Each has a one-letter code because that is what travels. A unit holding
// three packages is written "AAF", which is shorter than any count-plus-label
// scheme and parses without a separator, since unit numbers are digits and
// carrier codes are letters.

/**
 * `tint` and `ink` are the tile colours on the phone. They are approximations
 * of each carrier's livery, chosen so the six are told apart at a glance in a
 * dim package room. No logo artwork is used: the marks are trademarks, and
 * bundling images would mean the hosted page fetched more than four files.
 */
export const COURIERS = [
  { code: "A", name: "Amazon", tint: "#ff9900", ink: "#1a1a1a" },
  { code: "F", name: "FedEx",  tint: "#4d148c", ink: "#ffffff" },
  { code: "U", name: "UPS",    tint: "#5a3b1e", ink: "#ffd200" },
  { code: "S", name: "USPS",   tint: "#004b87", ink: "#ffffff" },
  { code: "D", name: "DHL",    tint: "#ffcc00", ink: "#d40511" },
  { code: "O", name: "Other",  tint: "#6b7280", ink: "#ffffff" },
];

/** The code used when the export's carrier column is empty or unreadable. */
export const UNKNOWN = "X";

const BY_CODE = new Map(COURIERS.map((c) => [c.code, c]));

/** "A" -> "Amazon". Unknown codes come back as a dash, never as undefined. */
export function courierName(code) {
  if (code === UNKNOWN) return "not recorded";
  return BY_CODE.get(String(code || "").toUpperCase())?.name || "\u2013";
}

export const isCourierCode = (code) => BY_CODE.has(String(code || "").toUpperCase());

// Longest and most specific first. "usps" must not fall through to the UPS
// rule, and "amzl" is what Amazon's own delivery arm shows up as.
const RULES = [
  [/amazon|amzl|\bamz\b/i, "A"],
  [/fedex|fed\s*ex|\bfdx\b/i, "F"],
  [/usps|postal|post\s*office|priority\s*mail/i, "S"],
  [/\bups\b|united\s*parcel/i, "U"],
  [/\bdhl\b/i, "D"],
];

/**
 * The export's free-text carrier column, as a code.
 *
 * Anything with text that matches none of the five becomes "Other" rather
 * than being dropped, so an OnTrac package still compares against an "Other"
 * on the walk. Blank becomes UNKNOWN, which is deliberately not the same
 * thing: "the box was unmarked" and "nobody filled the column in" lead to
 * different advice.
 */
export function normalizeCourier(text) {
  const s = String(text ?? "").trim();
  if (!s || s === "-") return UNKNOWN;
  for (const [re, code] of RULES) if (re.test(s)) return code;
  return "O";
}

/**
 * Should a carrier difference be reported as something to fix?
 *
 * No, in two cases, both of which would otherwise bury the real findings
 * under noise:
 *
 *   The export never said.    There is nothing to correct against. Setting it
 *                             to what the walk saw is still worth doing, so
 *                             this one does count, but see `fillsABlank`.
 *
 *   The walk said "Other".    "Other" means the walker could not tell. It
 *                             should not overrule a system that says Amazon,
 *                             or every unmarked box would turn into an
 *                             instruction to replace a real carrier with a
 *                             placeholder.
 */
export const worthCorrecting = (from, to) => to !== "O" && from !== to;

/** An edit that fills in a column the export left empty, rather than changing it. */
export const fillsABlank = (from) => from === UNKNOWN;

/**
 * Match one unit's parcels against the system's rows for it.
 *
 * This lives here, in the one module both sides import, because the phone
 * works it out at the end of the walk and the desk works it out again from
 * the typed code. If the two ever disagreed, the printed sheet would not say
 * what the walker was shown, and nobody would be able to tell which was
 * right. One function, no drift.
 *
 * @param expected carrier codes, OLDEST FIRST: position matters, because the
 *                 longest-standing parcel is the one to let go of first
 * @param found    carrier codes counted on the shelf, in any order
 * @returns indices into `expected`, plus the carriers left over
 */
export function matchCodes(expected, found) {
  const pool = [...found];
  const confirmed = [];
  let leftover = [];

  // Carriers that agree, newest first, so a short unit leaves its oldest.
  for (let i = expected.length - 1; i >= 0; i -= 1) {
    const j = pool.indexOf(expected[i]);
    if (j >= 0) { pool.splice(j, 1); confirmed.push(i); }
    else leftover.push(i);
  }
  leftover = leftover.reverse();

  // A parcel nobody could identify is spent first, so it settles quietly
  // against a row rather than turning a real carrier into a placeholder.
  pool.sort((a, b) => (a === "O" ? -1 : b === "O" ? 1 : 0));

  const edits = [];
  while (leftover.length && pool.length) {
    const at = leftover.shift();
    const to = pool.shift();
    if (worthCorrecting(expected[at], to)) edits.push({ at, from: expected[at], to });
    else confirmed.push(at);
  }

  return {
    confirmed: confirmed.sort((a, b) => a - b),
    edits,
    removed: leftover,
    added: pool,
  };
}
