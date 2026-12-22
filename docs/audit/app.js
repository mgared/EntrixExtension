// The desk side of the package room audit.
//
// Three screens: read the export, hand it to a phone, take the result back.
// The export is parsed here and never leaves the machine; what goes to the
// phone is unit numbers and counts, with no names attached.
//
// Nothing counted is shown on this screen before the walk is finished. The
// point of the audit is to find what the system has wrong, and a concierge
// who can see the expected total is being invited to make the numbers agree
// rather than to count what is actually there.

import { PACKAGE_ROOM, WALK_URL } from "../../src/config/franklin-helper.js";
import { readExport, bagByUnit } from "./csv.js";
import {
  packHandoff, newAuditId, readActionCode, unpackResult, poolSections,
} from "./payload.js";
import { compare, applyActions, logLine } from "./compare.js";
import { qrSvg, snapQrWidth, decodeQr } from "./qr.js";
import { renderReport } from "./report.js";
import { save, load, clear } from "./store.js";

const app = document.getElementById("app");
const stepBar = document.getElementById("steps");

// Everything the desk is holding. `rows` carries resident names, so it is
// kept here and in local storage only.
let state = null;

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const card = (title) => {
  const box = el("div", "card");
  if (title) box.appendChild(el("h2", null, title));
  return box;
};

function setSteps(now) {
  const order = ["Read the export", "Hand off to a phone", "Take the result back", "File it"];
  stepBar.textContent = "";
  order.forEach((label, i) => {
    const li = el("li", null, label);
    li.dataset.state = i < now ? "done" : i === now ? "now" : "next";
    stepBar.appendChild(li);
  });
}

const stamp = (d) => {
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return "";
  const hour = date.getHours();
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${date.getDate()}/${date.getMonth() + 1}, ${twelve}:${String(date.getMinutes()).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
};

/* ------------------------------------------------------------------ *
 * Screen one: read the export
 * ------------------------------------------------------------------ */

function screenStart(message) {
  setSteps(0);
  app.textContent = "";

  const box = card("Start a night audit");
  box.appendChild(el("p", null,
    "Download the package list from Elevated OS, then drop the file here. It is read on this machine only: nothing is uploaded, and nothing with a resident's name on it goes to the phone."));

  if (message) {
    const note = el("div", "note bad");
    note.appendChild(el("p", null, message));
    box.appendChild(note);
  }

  const drop = el("div", "drop");
  drop.tabIndex = 0;
  drop.setAttribute("role", "button");
  drop.appendChild(el("strong", null, "Drop the export here"));
  drop.appendChild(el("span", null, "or click to choose it. A .csv from Elevated OS."));

  const picker = el("input");
  picker.type = "file";
  picker.accept = ".csv,text/csv,text/plain";
  picker.hidden = true;

  drop.addEventListener("click", () => picker.click());
  drop.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); picker.click(); }
  });
  picker.addEventListener("change", () => {
    if (picker.files?.[0]) takeExport(picker.files[0]);
  });
  for (const type of ["dragenter", "dragover"]) {
    drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add("over"); });
  }
  for (const type of ["dragleave", "drop"]) {
    drop.addEventListener(type, () => drop.classList.remove("over"));
  }
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) takeExport(file);
  });

  box.appendChild(drop);
  box.appendChild(picker);
  app.appendChild(box);
}

async function takeExport(file) {
  let text;
  try {
    text = await file.text();
  } catch {
    screenStart("That file could not be read. Try downloading it again.");
    return;
  }

  const parsed = readExport(text, PACKAGE_ROOM);
  if (!parsed.ok) { screenStart(parsed.error); return; }
  if (!parsed.outstanding.length) {
    screenStart("That export has no outstanding packages in it, so there is nothing to audit. Check the filter on the download.");
    return;
  }

  const rows = parsed.placeable.concat(parsed.unplaceable);
  const times = parsed.outstanding
    .map((r) => r.checkedIn)
    .filter(Boolean)
    .sort();

  state = {
    id: newAuditId(),
    site: PACKAGE_ROOM.site || "",
    exportName: file.name || "export.csv",
    startedAt: new Date().toISOString(),
    oldest: times[0] || "",
    newest: times[times.length - 1] || "",
    placeable: parsed.placeable,
    unplaceable: parsed.unplaceable,
    rows,
  };
  await save(state);
  screenHandoff();
}

/* ------------------------------------------------------------------ *
 * Screen two: hand off, and take the result back
 * ------------------------------------------------------------------ */

async function screenHandoff() {
  setSteps(1);
  app.textContent = "";

  const expected = bagByUnit(state.placeable);
  const fragment = await packHandoff({
    id: state.id,
    site: state.site,
    takenAt: state.startedAt,
    room: PACKAGE_ROOM,
    expected,
  });

  const box = card("Hand it to the phone");
  const grid = el("div", "handoff");

  /* --- the code itself --- */
  const left = el("div");
  if (WALK_URL) {
    const url = `${WALK_URL}${WALK_URL.includes("#") ? "" : "#"}${fragment}`;
    const drawn = qrSvg(url, { title: "Scan to start the walk" });
    const holder = el("div", "qr");
    holder.innerHTML = drawn.svg; // our own markup, built from the matrix
    holder.style.width = `${snapQrWidth(drawn.size + 8, 420) + 28}px`;
    left.appendChild(holder);
    left.appendChild(el("div", "qr-note", `Audit ${state.id}`));
  } else {
    const warn = el("div", "note warn");
    warn.appendChild(el("p", null,
      "There is nowhere for the phone to open the walk yet. The walking page has to sit at an https address, because a phone cannot open an extension page."));
    warn.appendChild(el("p", null,
      "Put docs/audit/walk.html on any static host, then set WALK_URL in src/config/franklin-helper.js to that address. Nothing about the building goes into that file: the floors, the units and the counts all travel in the link."));
    left.appendChild(warn);
  }
  grid.appendChild(left);

  /* --- what it is and how to use it --- */
  const right = el("div");
  right.appendChild(el("p", null,
    "Scan this with the phone, then walk the room. The phone shows what it found only once you finish, so the count is honest."));

  const how = el("ol", "how");
  for (const [strong, rest] of [
    ["Scan the code", " with the phone camera."],
    ["Walk the room", " in the order the phone lists. Tap a unit once per package."],
    ["Finish on the phone", ". It compares and gives you a short code."],
    ["Type that code in below", " and print the sheet."],
  ]) {
    const li = el("li");
    li.appendChild(el("strong", null, strong));
    li.appendChild(document.createTextNode(rest));
    how.appendChild(li);
  }
  right.appendChild(how);

  // Enough to confirm the right file is loaded, and no counts: a total on
  // this screen is a target, and the walk is supposed to be blind.
  const facts = el("ul", "facts");
  for (const [k, v] of [
    ["Export", state.exportName],
    ["Oldest package", stamp(state.oldest.replace(" ", "T"))],
    ["Newest package", stamp(state.newest.replace(" ", "T"))],
    ["Audit", state.id],
  ]) {
    if (!v) continue;
    const li = el("li");
    li.appendChild(el("span", "k", k));
    li.appendChild(el("span", "v", v));
    facts.appendChild(li);
  }
  right.appendChild(facts);

  const restart = el("button", "quiet danger", "Start over with a different export");
  restart.addEventListener("click", async () => {
    if (!confirm("Throw this audit away and read a different export?")) return;
    await clear();
    state = null;
    screenStart();
  });
  right.appendChild(restart);
  grid.appendChild(right);

  box.appendChild(grid);
  app.appendChild(box);
  app.appendChild(screenReturn());
}

/* ------------------------------------------------------------------ *
 * The three ways a result comes back
 * ------------------------------------------------------------------ */

function screenReturn() {
  const box = card("When the walk is done");
  const ways = el("div", "ways");
  const panel = el("div");

  const tabs = [
    ["code", "Type the code", panelCode],
    ["scan", "Scan with the webcam", panelScan],
    ["file", "Upload from the phone", panelFile],
  ];

  let stop = null;
  const choose = (key) => {
    if (stop) { stop(); stop = null; }
    for (const button of ways.children) {
      button.setAttribute("aria-selected", String(button.dataset.key === key));
    }
    panel.textContent = "";
    const build = tabs.find((t) => t[0] === key)[2];
    stop = build(panel) || null;
  };

  for (const [key, label] of tabs) {
    const button = el("button", null, label);
    button.dataset.key = key;
    button.setAttribute("role", "tab");
    button.addEventListener("click", () => choose(key));
    ways.appendChild(button);
  }

  box.appendChild(ways);
  box.appendChild(panel);
  choose("code");
  return box;
}

function panelCode(host) {
  host.appendChild(el("p", null,
    "The phone shows a short code when the walk is finished. Type it exactly, including the last three letters, which are there to catch a slip."));

  const label = el("label", "field");
  label.appendChild(el("span", null, `Code from the phone, starting ${state.id}`));
  const input = el("input", "code");
  input.type = "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = `${state.id} 1130-3 0219-1 K7M`;
  label.appendChild(input);
  host.appendChild(label);

  // The typed code carries differences only, so unlike a scan or a file it
  // has no name in it. Asking here keeps the printed sheet a proper record.
  const who = el("label", "field");
  who.appendChild(el("span", null, "Who walked it (optional)"));
  const whoInput = el("input");
  whoInput.type = "text";
  whoInput.autocomplete = "name";
  whoInput.placeholder = "Name, for the printed record";
  who.appendChild(whoInput);
  host.appendChild(who);

  const feedback = el("div");
  host.appendChild(feedback);

  const go = el("button", "primary", "Read the code");
  go.disabled = true;
  host.appendChild(go);

  const check = () => {
    feedback.textContent = "";
    const raw = input.value.trim();
    if (raw.split(/[\s,;]+/).filter(Boolean).length < 2) { go.disabled = true; return null; }
    const read = readActionCode(raw, state.id);
    const note = el("div", `note ${read.ok ? "good" : "bad"}`);
    note.appendChild(el("p", null, read.ok
      ? read.actions.length
        ? `Reads clean. ${read.actions.length} change${read.actions.length === 1 ? "" : "s"} to make in Elevated OS.`
        : "Reads clean, and the walk found exactly what the system expected."
      : read.error));
    feedback.appendChild(note);
    go.disabled = !read.ok;
    return read;
  };

  input.addEventListener("input", check);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !go.disabled) { e.preventDefault(); go.click(); }
  });
  go.addEventListener("click", () => {
    const read = check();
    if (read?.ok) {
      finish({
        counted: applyActions(state.placeable, read.actions),
        auditor: whoInput.value.trim(),
        via: "code",
      });
    }
  });
  setTimeout(() => input.focus(), 0);
}

function panelFile(host) {
  host.appendChild(el("p", null,
    "The phone can save the result as a text file or as a picture of a code. Send it over Connecteam or email, then drop it here. Either kind works, and neither carries a resident's name."));

  const drop = el("div", "drop");
  drop.tabIndex = 0;
  drop.setAttribute("role", "button");
  drop.appendChild(el("strong", null, "Drop the file here"));
  drop.appendChild(el("span", null, "a .txt, or a photo or screenshot of the code"));

  const picker = el("input");
  picker.type = "file";
  picker.accept = "image/*,.txt,.json,text/plain";
  picker.hidden = true;

  const feedback = el("div");

  const handle = async (file) => {
    if (!file) return;
    feedback.textContent = "";
    const working = el("div", "note plain");
    working.appendChild(el("p", null, "Reading…"));
    feedback.appendChild(working);
    try {
      const payload = /^image\//.test(file.type) ? await readImage(file) : (await file.text()).trim();
      if (!payload) throw new Error("No code could be found in that picture. Try a straighter, closer shot.");
      await acceptPayload(payload, "file");
    } catch (err) {
      feedback.textContent = "";
      const note = el("div", "note bad");
      note.appendChild(el("p", null, err.message || "That file could not be read."));
      feedback.appendChild(note);
    }
  };

  drop.addEventListener("click", () => picker.click());
  drop.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); picker.click(); }
  });
  picker.addEventListener("change", () => handle(picker.files?.[0]));
  for (const type of ["dragenter", "dragover"]) {
    drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add("over"); });
  }
  for (const type of ["dragleave", "drop"]) {
    drop.addEventListener(type, () => drop.classList.remove("over"));
  }
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    handle(e.dataTransfer?.files?.[0]);
  });

  host.appendChild(drop);
  host.appendChild(picker);
  host.appendChild(feedback);
}

/** Pull a code out of a picture of one. */
async function readImage(file) {
  const bitmap = await createImageBitmap(file);
  // Big phone photos are slow to scan and no more readable, so come down to
  // something sensible while keeping the aspect ratio.
  const longest = Math.max(bitmap.width, bitmap.height);
  const scale = longest > 1600 ? 1600 / longest : 1;
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  const pixels = ctx.getImageData(0, 0, width, height);
  return decodeQr(pixels.data, width, height);
}

function panelScan(host) {
  host.appendChild(el("p", null,
    "Hold the phone up to the camera. If the laptop is shut under the monitor you will have to open the lid, which is usually slower than typing the code."));

  const feedback = el("div");
  host.appendChild(feedback);

  const video = el("video");
  video.muted = true;
  video.playsInline = true;
  host.appendChild(video);

  let stream = null;
  let running = true;

  const fail = (text) => {
    feedback.textContent = "";
    const note = el("div", "note bad");
    note.appendChild(el("p", null, text));
    feedback.appendChild(note);
  };

  (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 } },
      });
    } catch (err) {
      fail(err?.name === "NotAllowedError"
        ? "The camera was blocked. Allow it for this page and try again, or type the code instead."
        : "No camera could be opened on this machine. Type the code instead.");
      return;
    }
    video.srcObject = stream;
    await video.play().catch(() => {});

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let busy = false;

    const tick = async () => {
      if (!running) return;
      if (!busy && video.videoWidth) {
        busy = true;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const found = await decodeQr(pixels.data, canvas.width, canvas.height);
        busy = false;
        if (found && running) {
          running = false;
          stream.getTracks().forEach((t) => t.stop());
          try {
            await acceptPayload(found, "scan");
          } catch (err) {
            running = true;
            fail(err.message || "That code was not this audit's result.");
            requestAnimationFrame(tick);
          }
          return;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })();

  // Handed back so switching tabs releases the camera.
  return () => {
    running = false;
    stream?.getTracks().forEach((t) => t.stop());
  };
}

/** A payload from a scan or a file, which may be either shape. */
async function acceptPayload(payload, via) {
  const text = String(payload).trim();

  // The full result first, then the typed code, because someone may well
  // have put the short code in a text file.
  try {
    const result = await unpackResult(text.replace(/^.*#/, ""));
    if (result.id && state.id && result.id.toUpperCase() !== state.id.toUpperCase()) {
      throw new Error(`That result is from audit ${result.id}, not ${state.id}.`);
    }
    finish({
      counted: poolSections(result.sections),
      sections: result.sections,
      auditor: result.auditor,
      finishedAt: result.finishedAt,
      via,
    });
    return;
  } catch (err) {
    if (/different audit|not \w{4}/i.test(err.message || "")) throw err;
  }

  const read = readActionCode(text, state.id);
  if (!read.ok) throw new Error(read.error);
  finish({ counted: applyActions(state.placeable, read.actions), via });
}

/* ------------------------------------------------------------------ *
 * Screen three: the report
 * ------------------------------------------------------------------ */

function finish({ counted, sections, auditor, finishedAt, via }) {
  setSteps(3);
  app.textContent = "";

  const result = compare(state.placeable, counted, { sections: sections || {} });
  const line = logLine(result, state.site);

  const { tail } = renderReport(app, {
    site: state.site,
    auditId: state.id,
    auditor,
    finishedAt: finishedAt || new Date(),
    exportName: state.exportName,
    result,
    room: PACKAGE_ROOM,
    unplaceable: state.unplaceable,
    logLine: line,
    via,
  });

  const row = el("div", "row no-print");
  const copy = el("button", null, "Copy the log line");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(line);
      copy.textContent = "Copied";
      setTimeout(() => { copy.textContent = "Copy the log line"; }, 1600);
    } catch {
      copy.textContent = "Copy failed, select it by hand";
    }
  });
  const print = el("button", "primary", "Print this sheet");
  print.addEventListener("click", () => window.print());
  const done = el("button", "quiet danger", "Done, clear this audit");
  done.addEventListener("click", async () => {
    if (!confirm("Clear this audit from the machine? Print or copy anything you still need first.")) return;
    await clear();
    state = null;
    screenStart();
  });

  row.appendChild(copy);
  row.appendChild(print);
  row.appendChild(el("span", "spacer"));
  row.appendChild(done);
  tail.appendChild(row);
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

(async () => {
  const saved = await load();
  if (saved?.placeable?.length) {
    state = saved;
    screenHandoff();
  } else {
    screenStart();
  }
})();
