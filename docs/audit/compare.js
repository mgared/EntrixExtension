// The comparison itself.
//
// Each unit is matched package by package, by carrier. The question is no
// longer only "are there three parcels for 1130?" but "are they the three
// carriers the system thinks?". What it still says nothing about is which
// resident's name is on a parcel, which remains a later problem.
//
// The matching runs in four passes, and the order is the whole design:
//
//   1  Carriers that agree are confirmed, newest first, so that when a unit
//      is short it is the longest-standing parcel left over. That one is the
//      likeliest to have been collected and never scanned out.
//
//   2  Whatever is left on both sides is paired up and reported as a carrier
//      to change, not as a deletion and a re-entry. Deleting would reset the
//      package's check-in date, losing both the ageing signal this audit
//      depends on and whatever the system has recorded against that row.
//
//   3  System rows still unpaired come off: they are not in the room.
//
//   4  Parcels still unpaired go on: they are in the room and not recorded.

import { unitFloor } from "./csv.js";
import { UNKNOWN, matchCodes, fillsABlank, courierName } from "./couriers.js";

const asMap = (bag) => (bag instanceof Map ? bag : new Map(Object.entries(bag || {})));
const codesOf = (value) =>
  (Array.isArray(value) ? value.join("") : String(value || ""))
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .split("");

/** "2026-12-16 21:03" -> a Date, or null if the export wrote something else. */
export function parseStamp(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(text || "").trim());
  if (!m) return null;
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
  );
  return Number.isNaN(d.getTime()) ? null : d;
}

const daysBetween = (then, now) => Math.floor((now - then) / 86400000);

/** Oldest first, with undated rows last so they are never first to be deleted. */
function byAge(list) {
  return [...list].sort((a, b) => {
    const ta = parseStamp(a.checkedIn);
    const tb = parseStamp(b.checkedIn);
    if (!ta && !tb) return 0;
    if (!ta) return 1;
    if (!tb) return -1;
    return ta - tb;
  });
}

/**
 * Compare what the system holds against what the walk counted.
 *
 * @param rows     outstanding export rows whose unit sits on a shelf
 * @param found    unit -> the carrier of each parcel counted, as codes
 * @param options  { now, agedAfterDays, sections }
 */
export function compare(rows, found, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const agedAfter = options.agedAfterDays ?? 14;
  const foundMap = asMap(found);

  // Which sections each unit turned up in, for the report. Only the richer
  // return paths carry this; the typed code does not.
  const foundIn = new Map();
  for (const [sectionId, bag] of Object.entries(options.sections || {})) {
    for (const [unit, value] of asMap(bag)) {
      if (!codesOf(value).length) continue;
      if (!foundIn.has(unit)) foundIn.set(unit, []);
      foundIn.get(unit).push(sectionId);
    }
  }

  const byUnit = new Map();
  for (const row of rows) {
    if (!row.unit) continue;
    if (!byUnit.has(row.unit)) byUnit.set(row.unit, []);
    byUnit.get(row.unit).push(row);
  }

  const audited = [];
  const removals = [];
  const additions = [];
  const edits = [];
  const actions = [];
  const perUnit = [];

  const units = new Set([...byUnit.keys(), ...foundMap.keys()]);
  for (const unit of [...units].sort()) {
    const list = byAge(byUnit.get(unit) || []);
    const seen = codesOf(foundMap.get(unit));
    const where = foundIn.get(unit) || [];
    const tag = (row) => ({ ...row, foundIn: where });

    // The same matcher the phone ran at the end of the walk, so the sheet
    // says exactly what the walker was shown.
    const m = matchCodes(list.map((r) => r.courier), seen);

    for (const i of m.confirmed) audited.push(tag(list[i]));

    for (const { at, from, to } of m.edits) {
      edits.push({ ...tag(list[at]), from, to, filling: fillsABlank(from) });
      actions.push({ kind: "edit", unit, from, to });
    }

    for (const i of m.removed) {
      removals.push(tag(list[i]));
      const c = list[i].courier;
      actions.push({ kind: "remove", unit, courier: c === UNKNOWN ? "O" : c });
    }

    const extra = new Map();
    for (const code of m.added) {
      extra.set(code, (extra.get(code) || 0) + 1);
      actions.push({ kind: "add", unit, courier: code });
    }
    for (const [courier, count] of extra) {
      additions.push({ unit, courier, count, foundIn: where });
    }

    perUnit.push({
      unit,
      expected: list.length,
      found: seen.length,
      delta: seen.length - list.length,
      foundIn: where,
    });
  }

  // Advisories. Neither changes the audit; both are worth a line on the
  // report because they are the things a human should glance at.
  const aged = [...audited, ...edits]
    .map((row) => ({ row, at: parseStamp(row.checkedIn) }))
    .filter(({ at }) => at && daysBetween(at, now) >= agedAfter)
    .map(({ row, at }) => ({ ...row, ageDays: daysBetween(at, now) }))
    .sort((a, b) => b.ageDays - a.ageDays);

  // The flag and the notification text disagree often enough that the flag
  // cannot be trusted to find the fridge, so this is reported, not enforced.
  const perishableDoubt = [...audited, ...edits, ...removals].filter(
    (row) => !row.perishable && /perishable/i.test(row.notes || ""),
  );

  return {
    audited,
    removals,
    additions,
    edits,
    actions,
    perUnit,
    aged,
    perishableDoubt,
    totals: {
      inSystem: rows.length,
      counted: [...foundMap.values()].reduce((a, v) => a + codesOf(v).length, 0),
      audited: audited.length,
      removed: removals.length,
      added: additions.reduce((a, x) => a + x.count, 0),
      corrected: edits.length,
      unitsOff: perUnit.filter((u) => u.delta !== 0).length,
    },
  };
}

/**
 * Rebuild what the walk saw from the typed code, which carries only what
 * differs. Starting from the export and applying the actions lands on a bag
 * that compares to the same result, so the sheet comes out as it would from
 * a scan.
 */
export function applyActions(rows, actions) {
  const found = new Map();
  for (const row of rows) {
    if (!row.unit) continue;
    if (!found.has(row.unit)) found.set(row.unit, []);
    found.get(row.unit).push(row.courier || UNKNOWN);
  }

  const drop = (unit, code) => {
    const list = found.get(unit);
    if (!list) return false;
    // An exact carrier first; failing that any parcel, so a code naming a
    // carrier the export spells differently still takes one off.
    let i = list.indexOf(code);
    if (i < 0) i = list.length ? 0 : -1;
    if (i < 0) return false;
    list.splice(i, 1);
    return true;
  };

  for (const a of actions || []) {
    if (a.kind === "remove") drop(a.unit, a.courier);
    else if (a.kind === "add") {
      if (!found.has(a.unit)) found.set(a.unit, []);
      found.get(a.unit).push(a.courier);
    } else if (a.kind === "edit") {
      drop(a.unit, a.from);
      if (!found.has(a.unit)) found.set(a.unit, []);
      found.get(a.unit).push(a.to);
    }
  }

  for (const [unit, list] of [...found]) if (!list.length) found.delete(unit);
  return found;
}

/** One line for the shift log. */
export function logLine(result, site) {
  const t = result.totals;
  const bits = [];
  if (t.removed) bits.push(`${t.removed} removed from the system`);
  if (t.added) bits.push(`${t.added} added`);
  if (t.corrected) bits.push(`${t.corrected} carrier${t.corrected === 1 ? "" : "s"} corrected`);
  const tail = bits.length ? `${bits.join(", ")}.` : "everything matched.";
  return `Package room night audit completed${site ? ` at ${site}` : ""}. ${t.counted} packages checked; ${tail}`;
}

/** "Amazon to FedEx", or "set to FedEx" when the export never said. */
export function editPhrase(edit) {
  return edit.filling
    ? `set to ${courierName(edit.to)}`
    : `${courierName(edit.from)} to ${courierName(edit.to)}`;
}

/** Group rows by floor for the printed sheet, so it reads like the room. */
export function byFloor(rows) {
  const map = new Map();
  for (const row of rows) {
    const floor = row.unit ? unitFloor(row.unit) : 0;
    if (!map.has(floor)) map.set(floor, []);
    map.get(floor).push(row);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([floor, list]) => ({
      floor,
      rows: list.sort((a, b) => String(a.unit).localeCompare(String(b.unit))),
    }));
}
