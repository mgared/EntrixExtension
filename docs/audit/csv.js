// Reads the package export that Elevated OS downloads at the desk.
//
// Nothing here touches the network. The file is read with FileReader in the
// page and parsed in memory, because it carries resident names and unit
// numbers and there is no reason for any of that to leave the machine.

import { normalizeCourier, UNKNOWN } from "./couriers.js";

/**
 * Split CSV text into rows of fields.
 *
 * Hand-rolled rather than pulled from a library because the grammar is small
 * and the alternative is shipping a dependency into an extension page for the
 * sake of one function. Handles quoted fields, commas and newlines inside
 * quotes, doubled quotes as an escape, CRLF, and a leading byte-order mark.
 */
export function parseCsv(text) {
  const src = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let field = "";
  let row = [];
  let quoted = false;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];

    if (quoted) {
      if (ch === '"') {
        // A doubled quote inside a quoted field is a literal quote; a lone
        // one closes the field.
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      // Close the row on either newline style, and swallow the LF of a CRLF.
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  // Whatever is still in hand when the text runs out is the last row, unless
  // the file ended on a newline and there is nothing pending.
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((f) => String(f).trim() !== ""));
}

// Header names are matched loosely, so an export with slightly different
// capitalisation or punctuation still reads. The key is the canonical name;
// the value is a list of things that header might be called.
const COLUMNS = {
  id: ["id"],
  checkedIn: ["checkedin"],
  checkedOut: ["checkedout"],
  resident: ["residentname", "resident"],
  unit: ["unit", "unitnumber", "apartment"],
  tracking: ["trackingnumber", "tracking"],
  carrier: ["carrier"],
  perishable: ["perishable"],
  status: ["status"],
  notes: ["notescomments", "notes", "comments"],
};

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const blank = (v) => {
  const s = String(v ?? "").trim();
  return s === "" || s === "-";
};

/**
 * A row still at the desk.
 *
 * `Checked Out` is the signal rather than `Status`, because an empty checkout
 * is unambiguous across every export setting while status wording is not.
 * Status is then used only to drop rows that plainly say the package has
 * gone, which covers an export that fills one column but not the other.
 */
function isOutstanding(row) {
  if (!blank(row.checkedOut)) return false;
  return !/picked|collect|deliver|complete|clos|retriev|return/i.test(row.status || "");
}

/**
 * Normalise a unit into the four-digit form the export uses, so "415", "0415"
 * and " 415 " all land on the same shelf.
 *
 * Returns null for anything that is not a unit number, which the caller
 * surfaces rather than silently dropping.
 */
export function normalizeUnit(value) {
  const digits = String(value ?? "").trim();
  if (!/^\d{3,4}$/.test(digits)) return null;
  return digits.padStart(4, "0");
}

export const unitFloor = (unit) => Number(String(unit).slice(0, 2));
export const unitNumber = (unit) => Number(String(unit).slice(2));

/**
 * Parse an export into the shape the audit works with.
 *
 * `placeable` is everything the walk can account for. `unplaceable` is rows
 * whose unit does not sit on any shelf in the room definition — a commercial
 * unit, a typo, a floor the room has no shelf for. Those are reported rather
 * than dropped, because a package that quietly vanishes from an audit is
 * worse than one that needs a human to look at it.
 */
export function readExport(text, room) {
  const table = parseCsv(text);
  if (!table.length) {
    return { ok: false, error: "That file has no rows in it.", rows: [] };
  }

  const header = table[0].map(slug);
  const index = {};
  for (const [key, aliases] of Object.entries(COLUMNS)) {
    index[key] = header.findIndex((h) => aliases.includes(h));
  }

  if (index.unit < 0) {
    return {
      ok: false,
      error:
        "That file has no Unit column, so there is nothing to match against the shelves. Is it the package export?",
      rows: [],
    };
  }

  const at = (cells, key) => (index[key] >= 0 ? String(cells[index[key]] ?? "").trim() : "");

  const all = table.slice(1).map((cells, i) => {
    const row = {
      line: i + 2,
      id: at(cells, "id"),
      checkedIn: at(cells, "checkedIn"),
      checkedOut: at(cells, "checkedOut"),
      resident: at(cells, "resident"),
      unitRaw: at(cells, "unit"),
      tracking: at(cells, "tracking"),
      carrier: at(cells, "carrier"),
      perishable: /^y/i.test(at(cells, "perishable")),
      status: at(cells, "status"),
      notes: at(cells, "notes"),
    };
    row.unit = normalizeUnit(row.unitRaw);
    // The one-letter code is what the comparison works in; `carrier` keeps the
    // export's own wording, so a sheet can say "OnTrac" rather than "Other".
    row.courier = normalizeCourier(row.carrier);
    return row;
  });

  const outstanding = all.filter(isOutstanding);
  const collected = all.length - outstanding.length;

  // A floor is only walkable if the room definition has a grid for it.
  const floors = new Set((room?.floors || []).map((f) => f.floor));
  const placeable = [];
  const unplaceable = [];
  for (const row of outstanding) {
    if (row.unit && floors.has(unitFloor(row.unit))) placeable.push(row);
    else unplaceable.push(row);
  }

  return {
    ok: true,
    rows: all,
    outstanding,
    collected,
    placeable,
    unplaceable,
    hasStatus: index.status >= 0,
    hasCheckedOut: index.checkedOut >= 0,
  };
}

/**
 * unit -> the carrier of each package the system says is here, as codes.
 *
 * This is what travels to the phone. It is the tally plus one letter per
 * package, which is all the comparison needs to tell "two parcels, one of
 * them FedEx" from "two parcels, both Amazon".
 */
export function bagByUnit(rows) {
  const out = new Map();
  for (const row of rows) {
    if (!row.unit) continue;
    if (!out.has(row.unit)) out.set(row.unit, []);
    out.get(row.unit).push(row.courier || UNKNOWN);
  }
  for (const list of out.values()) list.sort();
  return out;
}
