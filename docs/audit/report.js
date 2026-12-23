// The sheet that comes out at the end.
//
// It is the export back again with an audited column, which is what makes it
// usable as a worklist in Elevated OS and as a record afterwards. Everything
// is built with textContent rather than markup, because resident names come
// out of a file and do not belong anywhere near innerHTML.

import { byFloor, editPhrase } from "./compare.js";
import { courierName } from "./couriers.js";

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th", "11th", "12th"];
const floorName = (n) => ORDINAL[n] || `${n}th`;

/** "2026-12-16 21:02" -> "16 Dec, 9:02 PM" */
function shortStamp(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(text || "").trim());
  if (!m) return String(text || "");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const hour = Number(m[4]);
  const suffix = hour < 12 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${Number(m[3])} ${months[Number(m[2]) - 1]}, ${twelve}:${m[5]} ${suffix}`;
}

function longStamp(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const months = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];
  const hour = d.getHours();
  const suffix = hour < 12 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}, ${twelve}:${String(d.getMinutes()).padStart(2, "0")} ${suffix}`;
}

const WAY = {
  code: "typed code",
  scan: "scanned from the phone",
  file: "file from the phone",
};

/**
 * Build the whole sheet into `host`.
 *
 * @param host   element to fill
 * @param data   { site, auditId, auditor, finishedAt, exportName, result,
 *                 room, unplaceable, via }
 */
export function renderReport(host, data) {
  const { result, room } = data;
  const t = result.totals;
  host.textContent = "";

  const sectionLabel = new Map((room?.sections || []).map((s) => [s.id, s.label]));
  const whereText = (ids) =>
    (ids || []).map((id) => sectionLabel.get(id) || id).join(", ");
  const knowsWhere = result.audited.some((r) => r.foundIn?.length);

  /* ---- heading ---- */
  const head = el("div", "card");
  head.appendChild(el("h2", null, "Package room night audit"));

  const facts = el("ul", "facts");
  const fact = (k, v) => {
    if (!v) return;
    const li = el("li");
    li.appendChild(el("span", "k", k));
    li.appendChild(el("span", "v", v));
    facts.appendChild(li);
  };
  fact("Building", data.site || "");
  fact("Walked by", data.auditor || "Not recorded");
  fact("Finished", longStamp(data.finishedAt || new Date()));
  fact("Export", data.exportName || "");
  fact("Audit", `${data.auditId || ""}${data.via ? ` (${WAY[data.via] || data.via})` : ""}`);
  head.appendChild(facts);

  const tallies = el("div", "tallies");
  const tally = (n, label, kind) => {
    const box = el("div", `tally${kind ? ` is-${kind}` : ""}`);
    box.appendChild(el("b", null, String(n)));
    box.appendChild(el("span", null, label));
    tallies.appendChild(box);
  };
  tally(t.inSystem, "in the system");
  tally(t.counted, "counted");
  tally(t.audited, "confirmed", t.audited ? "ok" : null);
  tally(t.removed, "to remove", t.removed ? "remove" : null);
  tally(t.added, "to add", t.added ? "add" : null);
  tally(t.corrected, "to relabel", t.corrected ? "edit" : null);
  head.appendChild(tallies);
  host.appendChild(head);

  /* ---- what to do ---- */
  const work = el("div", "card");
  work.appendChild(el("h2", null, "What to change in Elevated OS"));

  if (!t.removed && !t.added && !t.corrected) {
    const good = el("div", "note good");
    good.appendChild(el("p", null,
      "Nothing to change. Every package in the system was found, each with the carrier the system expected, and nothing was on the shelves it did not already know about."));
    work.appendChild(good);
  }

  if (t.removed) {
    work.appendChild(el("h3", null, `Remove from the system (${t.removed})`));
    work.appendChild(el("p", "tight",
      "These are logged as still here but were not found on the walk. Where a unit was short by fewer packages than it holds, the longest-standing ones are listed, because those are the most likely to have been collected without being scanned out."));
    work.appendChild(rowTable(result.removals, { showWhere: false }));
  }

  if (t.corrected) {
    work.appendChild(el("h3", null, `Change the carrier (${t.corrected})`));
    work.appendChild(el("p", "tight",
      "The package is on the shelf and the count is right, but the label does not match the row. Edit the carrier on these rather than deleting and re-adding them: deleting would reset the check-in date, and the sheet above depends on that date to tell you what has been sitting too long."));
    const table = el("table");
    const thead = el("thead");
    const hr = el("tr");
    for (const [label, cls] of [["Unit", "num"], ["Resident", ""], ["Checked in", "num"], ["ID", "num"], ["Change to", ""]]) {
      hr.appendChild(el("th", cls, label));
    }
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = el("tbody");
    for (const row of result.edits) {
      const tr = el("tr");
      tr.appendChild(el("td", "num unit", row.unit || ""));
      tr.appendChild(el("td", "who", row.resident || ""));
      tr.appendChild(el("td", "num", shortStamp(row.checkedIn)));
      tr.appendChild(el("td", "num", row.id || ""));
      const cell = el("td");
      cell.appendChild(el("span", "badge edit", editPhrase(row)));
      tr.appendChild(cell);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    work.appendChild(table);
  }

  if (t.added) {
    work.appendChild(el("h3", null, `Add to the system (${t.added})`));
    work.appendChild(el("p", "tight",
      "Found on the shelves with no matching row. Log these in and notify the resident."));
    const table = el("table");
    const thead = el("thead");
    const hr = el("tr");
    for (const [label, cls] of [["Unit", "num"], ["Floor", ""], ["Carrier", ""], ["How many", "num"], ["Found in", ""]]) {
      hr.appendChild(el("th", cls, label));
    }
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = el("tbody");
    for (const add of result.additions) {
      const tr = el("tr");
      tr.appendChild(el("td", "num unit", add.unit));
      tr.appendChild(el("td", null, `${floorName(Number(add.unit.slice(0, 2)))} floor`));
      tr.appendChild(el("td", null, courierName(add.courier)));
      tr.appendChild(el("td", "num", String(add.count)));
      tr.appendChild(el("td", null, whereText(add.foundIn) || "Not recorded"));
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    work.appendChild(table);
  }
  host.appendChild(work);

  /* ---- advisories ---- */
  const notes = [];
  if (data.unplaceable?.length) {
    notes.push([
      "warn",
      `${data.unplaceable.length} package${data.unplaceable.length === 1 ? "" : "s"} in the export sit on a unit the room has no shelf for, so the walk could not account for ${data.unplaceable.length === 1 ? "it" : "them"}: ` +
        `${data.unplaceable.map((r) => r.unitRaw || "(blank)").join(", ")}. Check these by hand.`,
    ]);
  }
  if (result.aged?.length) {
    notes.push([
      "plain",
      `${result.aged.length} confirmed package${result.aged.length === 1 ? " has" : "s have"} been here a fortnight or more: ` +
        `${result.aged.slice(0, 8).map((r) => `${r.unit} (${r.ageDays} days)`).join(", ")}` +
        `${result.aged.length > 8 ? ", and others" : ""}. They are on the shelf and counted; they may just need chasing.`,
    ]);
  }
  if (result.perishableDoubt?.length) {
    notes.push([
      "plain",
      `${result.perishableDoubt.length} row${result.perishableDoubt.length === 1 ? "" : "s"} describe a perishable package but are not flagged perishable in the system ` +
        `(${result.perishableDoubt.map((r) => r.unit).join(", ")}). The flag cannot be relied on to find the fridge.`,
    ]);
  }
  if (notes.length) {
    const box = el("div", "card");
    box.appendChild(el("h2", null, "Worth a look"));
    for (const [kind, text] of notes) {
      const note = el("div", `note ${kind}`);
      note.appendChild(el("p", null, text));
      box.appendChild(note);
    }
    host.appendChild(box);
  }

  /* ---- the full roll ---- */
  const roll = el("div", "card");
  roll.appendChild(el("h2", null, "Every package in the export"));
  roll.appendChild(el("p", null,
    "Grouped by floor so it reads in the same order as the room. A tick means it was found on the walk, with the carrier the system expected."));

  const everything = [
    ...result.audited.map((r) => ({ ...r, gone: false })),
    ...result.edits.map((r) => ({ ...r, gone: false, relabel: editPhrase(r) })),
    ...result.removals.map((r) => ({ ...r, gone: true })),
  ];
  for (const group of byFloor(everything)) {
    const heading = el("h3", "floor-head", `${floorName(group.floor)} floor `);
    const count = group.rows.filter((r) => !r.gone).length;
    heading.appendChild(el("span", null, `${count} of ${group.rows.length} confirmed`));
    roll.appendChild(heading);
    roll.appendChild(rowTable(group.rows, { showWhere: knowsWhere, showState: true, where: whereText }));
  }
  host.appendChild(roll);

  /* ---- the log line ---- */
  const tail = el("div", "card");
  tail.appendChild(el("h2", null, "For the shift log"));
  tail.appendChild(el("div", "logline", data.logLine || ""));
  host.appendChild(tail);

  return { tail };
}

/** One table of export rows. `where` turns section ids into their labels. */
function rowTable(rows, { showWhere = false, showState = false, where = () => "" } = {}) {
  const table = el("table");
  const thead = el("thead");
  const hr = el("tr");
  const columns = [["Unit", "num"], ["Resident", ""], ["Checked in", "num"], ["Carrier", ""], ["ID", "num"]];
  if (showWhere) columns.push(["Found in", ""]);
  if (showState) columns.push(["Audited", ""]);
  for (const [label, cls] of columns) hr.appendChild(el("th", cls, label));
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = el("tbody");
  for (const row of rows) {
    const tr = el("tr", row.gone ? "out" : "");
    tr.appendChild(el("td", "num unit", row.unit || row.unitRaw || ""));
    tr.appendChild(el("td", "who", row.resident || ""));
    tr.appendChild(el("td", "num", shortStamp(row.checkedIn)));
    const carrier = el("td");
    carrier.appendChild(el("span", null, row.carrier || "\u2013"));
    if (row.relabel) carrier.appendChild(el("span", "was", ` \u2192 ${row.relabel.replace(/^.* to /, "")}`));
    tr.appendChild(carrier);
    tr.appendChild(el("td", "num", row.id || ""));
    if (showWhere) tr.appendChild(el("td", null, where(row.foundIn)));
    if (showState) {
      const cell = el("td");
      const [cls, text] = row.gone ? ["out", "Removed"]
        : row.relabel ? ["edit", "Relabel"]
        : ["in", "\u2713"];
      cell.appendChild(el("span", `badge ${cls}`, text));
      tr.appendChild(cell);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  return table;
}
