// The comparison itself.
//
// Version one answers one question per unit: does the number of packages the
// system holds match the number on the shelves? It deliberately says nothing
// about whether those packages carry the right resident's name or the right
// carrier. Getting the counts to agree is the whole job for now.

import { unitFloor } from "./csv.js";

const asMap = (tally) => (tally instanceof Map ? tally : new Map(Object.entries(tally || {})));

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

/**
 * Compare what the system holds against what the walk counted.
 *
 * @param rows      outstanding export rows whose unit sits on a shelf
 * @param counted   unit -> how many were counted across every section
 * @param options   { now, agedAfterDays, sections }
 */
export function compare(rows, counted, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const agedAfter = options.agedAfterDays ?? 14;
  const countedMap = asMap(counted);

  // Which sections each unit turned up in, for the report. Only the richer
  // return paths carry this; the typed code does not.
  const foundIn = new Map();
  for (const [sectionId, tally] of Object.entries(options.sections || {})) {
    for (const [unit, n] of asMap(tally)) {
      if (!Number(n)) continue;
      if (!foundIn.has(unit)) foundIn.set(unit, []);
      foundIn.get(unit).push(sectionId);
    }
  }

  // Group the system's rows by unit, oldest first. Oldest first is what makes
  // the removal suggestion sensible: when a unit is short, the package most
  // likely already collected and never scanned out is the one that has been
  // sitting there longest.
  const byUnit = new Map();
  for (const row of rows) {
    if (!row.unit) continue;
    if (!byUnit.has(row.unit)) byUnit.set(row.unit, []);
    byUnit.get(row.unit).push(row);
  }
  for (const list of byUnit.values()) {
    list.sort((a, b) => {
      const ta = parseStamp(a.checkedIn);
      const tb = parseStamp(b.checkedIn);
      // A row with no readable date sorts last, so it is never the first
      // thing suggested for deletion.
      if (!ta && !tb) return 0;
      if (!ta) return 1;
      if (!tb) return -1;
      return ta - tb;
    });
  }

  const audited = [];
  const removals = [];
  const additions = [];
  const perUnit = [];

  const units = new Set([...byUnit.keys(), ...countedMap.keys()]);
  for (const unit of [...units].sort()) {
    const list = byUnit.get(unit) || [];
    const expected = list.length;
    const found = Number(countedMap.get(unit) || 0);
    const where = foundIn.get(unit) || [];

    perUnit.push({ unit, expected, found, delta: found - expected, foundIn: where });

    if (found >= expected) {
      // Every row is accounted for; anything over is new to the system.
      for (const row of list) audited.push({ ...row, foundIn: where });
      if (found > expected) {
        additions.push({ unit, count: found - expected, foundIn: where });
      }
    } else {
      // Short. The oldest (expected - found) come off the system.
      const short = expected - found;
      list.forEach((row, i) => {
        if (i < short) removals.push({ ...row, foundIn: where });
        else audited.push({ ...row, foundIn: where });
      });
    }
  }

  // Advisories. Neither changes the audit; both are worth a line on the
  // report because they are the things a human should glance at.
  const aged = audited
    .map((row) => ({ row, at: parseStamp(row.checkedIn) }))
    .filter(({ at }) => at && daysBetween(at, now) >= agedAfter)
    .map(({ row, at }) => ({ ...row, ageDays: daysBetween(at, now) }))
    .sort((a, b) => b.ageDays - a.ageDays);

  // The flag and the notification text disagree often enough that the flag
  // cannot be trusted to find the fridge, so this is reported, not enforced.
  const perishableDoubt = [...audited, ...removals].filter(
    (row) => !row.perishable && /perishable/i.test(row.notes || ""),
  );

  return {
    audited,
    removals,
    additions,
    perUnit,
    diffs: perUnit.filter((u) => u.delta !== 0).map(({ unit, delta }) => ({ unit, delta })),
    aged,
    perishableDoubt,
    totals: {
      inSystem: rows.length,
      counted: [...countedMap.values()].reduce((a, b) => a + Number(b || 0), 0),
      audited: audited.length,
      removed: removals.length,
      added: additions.reduce((a, x) => a + x.count, 0),
      unitsOff: perUnit.filter((u) => u.delta !== 0).length,
    },
  };
}

/**
 * Rebuild the full picture from the typed code, which carries differences
 * only. The export supplies everything else, so the report comes out the same
 * as it would from a scan.
 */
export function applyDiffs(rows, diffs) {
  const counted = new Map();
  for (const row of rows) {
    if (!row.unit) continue;
    counted.set(row.unit, (counted.get(row.unit) || 0) + 1);
  }
  for (const { unit, delta } of diffs || []) {
    counted.set(unit, Math.max(0, (counted.get(unit) || 0) + delta));
  }
  return counted;
}

/** One line for the shift log. */
export function logLine(result, site) {
  const t = result.totals;
  const bits = [];
  if (t.removed) bits.push(`${t.removed} removed from the system`);
  if (t.added) bits.push(`${t.added} added`);
  const tail = bits.length ? `${bits.join(", ")}.` : "everything matched.";
  return `Package room night audit completed${site ? ` at ${site}` : ""}. ${t.counted} packages checked; ${tail}`;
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
