// Everything that moves between the desk computer and the phone.
//
// Two directions, three shapes:
//
//   computer -> phone   a QR code carrying the room layout and what the
//                       system expects to find. Compressed and encoded, so
//                       the counts are not legible in the address bar during
//                       the walk. That is to stop casual glancing, not a
//                       determined person with developer tools.
//
//   phone -> computer   a short typed code carrying only the differences,
//                       or the full per-section tally as a QR or a file.
//
// The expected counts have to travel to the phone because the phone does the
// comparison offline, with no webcam and no server to send anything to.

// Crockford's base32: no I, L, O or U, so nothing in a typed code can be
// misread as a digit or confused for another letter.
const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const B32_LOOKUP = (() => {
  const map = new Map();
  for (let i = 0; i < B32.length; i += 1) map.set(B32[i], i);
  // The characters Crockford drops, folded onto what they look like.
  map.set("I", 1);
  map.set("L", 1);
  map.set("O", 0);
  map.set("U", B32.indexOf("V"));
  return map;
})();

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

// Written out rather than using btoa or Buffer, so the browser and Node agree
// byte for byte and the unit tests mean something.
function bytesToBase64url(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b === undefined) break;
    out += B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c === undefined) break;
    out += B64[c & 63];
  }
  return out;
}

function base64urlToBytes(text) {
  const src = String(text || "").replace(/[^A-Za-z0-9\-_]/g, "");
  const out = new Uint8Array(Math.floor((src.length * 3) / 4));
  let n = 0;
  let acc = 0;
  let bits = 0;
  for (const ch of src) {
    const v = B64.indexOf(ch);
    if (v < 0) continue;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n] = (acc >> bits) & 0xff;
      n += 1;
    }
  }
  return out.subarray(0, n);
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function pipe(bytes, stream) {
  const piped = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(piped).arrayBuffer());
}

const canCompress = () => typeof CompressionStream === "function";

/* ------------------------------------------------------------------ *
 * Bag format
 *
 * A bag is unit -> the carrier of each package there, one letter each.
 * Written floor by floor, which costs two characters per unit instead of
 * four and keeps the QR small:
 *
 *   2:01AAF,06AUU,09A,16F;3:06AA,08F;11:16S,27A,30AD
 *
 * Unit 01 on the second floor holds three packages: two Amazon and a FedEx.
 * No separator is needed between the unit and its carriers because units are
 * digits and carriers are letters.
 *
 * Carrying one letter per package rather than a count costs about a third
 * more characters than the counts-only format this replaces, which the QR
 * absorbs without changing version.
 * ------------------------------------------------------------------ */

const asMap = (bag) => (bag instanceof Map ? bag : new Map(Object.entries(bag || {})));

/** Accepts "AAF" or ["A","A","F"], and sorts so the same bag encodes the same. */
const asCodes = (value) =>
  (Array.isArray(value) ? value.join("") : String(value || ""))
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .split("")
    .sort()
    .join("");

export function encodeBag(bag) {
  const byFloor = new Map();
  for (const [unit, value] of asMap(bag)) {
    const codes = asCodes(value);
    if (!codes) continue;
    const floor = Number(String(unit).slice(0, 2));
    const number = String(unit).slice(2);
    if (!byFloor.has(floor)) byFloor.set(floor, []);
    byFloor.get(floor).push([number, codes]);
  }

  return [...byFloor.keys()]
    .sort((a, b) => a - b)
    .map((floor) => {
      const units = byFloor
        .get(floor)
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([number, codes]) => `${number}${codes}`)
        .join(",");
      return `${floor}:${units}`;
    })
    .join(";");
}

export function decodeBag(text) {
  const out = new Map();
  for (const group of String(text || "").split(";")) {
    if (!group.trim()) continue;
    const [floorPart, unitsPart = ""] = group.split(":");
    const floor = Number(floorPart);
    if (!Number.isFinite(floor)) continue;
    for (const entry of unitsPart.split(",")) {
      const m = /^(\d{1,2})([A-Z]+)$/.exec(entry.trim().toUpperCase());
      if (!m) continue;
      const unit = String(floor).padStart(2, "0") + m[1].padStart(2, "0");
      const codes = m[2].split("");
      out.set(unit, [...(out.get(unit) || []), ...codes]);
    }
  }
  return out;
}

/** unit -> how many, for the places that only care about the count. */
export function countsOf(bag) {
  const out = new Map();
  for (const [unit, value] of asMap(bag)) {
    const n = asCodes(value).length;
    if (n) out.set(unit, n);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The hand-off: computer -> phone
 * ------------------------------------------------------------------ */

/** Four characters, enough that a code from last night will not validate. */
export function newAuditId() {
  const bytes = new Uint8Array(4);
  (globalThis.crypto || globalThis.msCrypto).getRandomValues(bytes);
  return [...bytes].map((b) => B32[b % 32]).join("");
}

/**
 * Pack the room and the expected counts into something a QR can carry.
 *
 * The room layout travels too, so the hosted page the phone opens holds no
 * building data of its own. Keys are short because every byte is a bigger QR.
 */
export async function packHandoff({ id, site, takenAt, room, expected }) {
  const body = {
    v: 2,
    id,
    s: site || "",
    t: takenAt || new Date().toISOString(),
    // floors as [floor, lastUnit], since every grid starts at 01
    f: (room?.floors || []).map((f) => [f.floor, f.to]),
    // sections in walking order as [id, kind, floor]
    k: (room?.sections || []).map((x) => [x.id, x.kind === "anyFloor" ? "a" : "f", x.floor ?? 0]),
    // labels and placements, so the wording stays with the building rather
    // than being baked into a page that is hosted in the open
    l: (room?.sections || []).map((x) => x.label),
    p: (room?.sections || []).map((x) => x.note || ""),
    n: room?.skipNote || "",
    e: encodeBag(expected),
  };

  const json = encoder.encode(JSON.stringify(body));
  if (!canCompress()) return `0${bytesToBase64url(json)}`;
  const squeezed = await pipe(json, new CompressionStream("deflate-raw"));
  return `1${bytesToBase64url(squeezed)}`;
}

export async function unpackHandoff(blob) {
  const text = String(blob || "").replace(/^#/, "");
  const marker = text[0];
  const rest = text.slice(1);
  let json;
  if (marker === "1") {
    if (!canCompress()) throw new Error("This browser cannot read a compressed audit link.");
    json = decoder.decode(await pipe(base64urlToBytes(rest), new DecompressionStream("deflate-raw")));
  } else if (marker === "0") {
    json = decoder.decode(base64urlToBytes(rest));
  } else {
    throw new Error("That is not an audit link.");
  }

  const body = JSON.parse(json);
  if (body.v !== 2) {
    throw new Error(
      "That audit link was made by a different version of the desk page. Start the audit again from the computer.",
    );
  }

  return {
    id: body.id,
    site: body.s,
    takenAt: body.t,
    room: {
      skipNote: body.n || "",
      floors: (body.f || []).map(([floor, to]) => ({ floor, from: 1, to })),
      sections: (body.k || []).map(([sid, kind, floor], i) => ({
        id: sid,
        kind: kind === "a" ? "anyFloor" : "floor",
        floor: floor || null,
        label: (body.l || [])[i] || sid,
        note: (body.p || [])[i] || "",
      })),
    },
    expected: decodeBag(body.e),
  };
}

/* ------------------------------------------------------------------ *
 * The return trip: phone -> computer
 * ------------------------------------------------------------------ */

// CRC-16/CCITT-FALSE. Catches the single-character and transposition typos a
// hand-copied code actually suffers from.
function crc16(text) {
  let crc = 0xffff;
  for (const ch of String(text)) {
    crc ^= ch.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

// Fifteen bits of it, as three characters. A wrong code gets through about
// once in thirty thousand, which is well past what a typed line needs.
const checkChars = (canonical) => {
  const v = crc16(canonical) & 0x7fff;
  return B32[(v >> 10) & 31] + B32[(v >> 5) & 31] + B32[v & 31];
};

/** One action as its token. The same shape goes into the checksum. */
function token(action) {
  if (action.kind === "edit") return `${action.unit}${action.from}>${action.to}`;
  const codes = asCodes(action.codes || action.courier || "");
  return `${action.unit}${action.kind === "add" ? "+" : "-"}${codes}`;
}

const canonical = (id, actions) =>
  [String(id).toUpperCase(), ...actions.map(token).sort()].join(" ");

/**
 * Collapse one action per package into one token per unit and kind, so three
 * Amazon parcels leaving unit 1130 read "1130-AAA" rather than three tokens.
 * Edits stay separate: each names its own before and after.
 */
function groupActions(actions) {
  const removes = new Map();
  const adds = new Map();
  const edits = [];
  for (const a of actions) {
    if (a.kind === "edit") { edits.push(a); continue; }
    const into = a.kind === "add" ? adds : removes;
    into.set(a.unit, (into.get(a.unit) || "") + (a.courier || "O"));
  }
  const out = [];
  for (const [unit, codes] of removes) out.push({ kind: "remove", unit, codes });
  for (const [unit, codes] of adds) out.push({ kind: "add", unit, codes });
  out.push(...edits);
  return out.sort((a, b) => token(a).localeCompare(token(b)));
}

/**
 * The typed code. Differences only, which is what keeps it short enough that
 * someone will actually type it:
 *
 *   A7X2 0219-A 0415+F 0214A>F K7M
 *
 * A minus is in the system but not on the shelf, so take it off. A plus is on
 * the shelf but not in the system, so put it on. An arrow is the same package
 * either way, carrying a different label than the system thinks: change the
 * carrier rather than deleting and re-adding, which would reset its date.
 */
export function buildActionCode(id, actions) {
  const list = groupActions(actions || []);
  const body = list.length ? list.map(token).join(" ") : "OK";
  return `${String(id).toUpperCase()} ${body} ${checkChars(canonical(id, list))}`;
}

/**
 * Read a code back, rejecting one meant for a different audit and one that
 * has been mistyped. A code that silently produced a plausible but wrong
 * audit record would be worse than no code at all.
 */
export function readActionCode(text, expectedId) {
  const tokens = String(text || "")
    .toUpperCase()
    .split(/[\s,;]+/)
    .filter(Boolean);

  if (tokens.length < 2) return { ok: false, error: "That code looks incomplete." };

  const id = tokens[0];
  const check = tokens[tokens.length - 1];
  const middle = tokens.slice(1, -1);

  if (expectedId && id !== String(expectedId).toUpperCase()) {
    return {
      ok: false,
      error: `That code is from a different audit (it starts ${id}, this one is ${String(
        expectedId,
      ).toUpperCase()}). Check you are reading tonight's.`,
    };
  }

  const actions = [];
  const seen = [];
  for (const raw of middle) {
    if (raw === "OK" || raw === "NONE") continue;

    const edit = /^(\d{4})([A-Z])>([A-Z])$/.exec(raw);
    if (edit) {
      actions.push({ kind: "edit", unit: edit[1], from: edit[2], to: edit[3] });
      seen.push({ kind: "edit", unit: edit[1], from: edit[2], to: edit[3] });
      continue;
    }

    const bulk = /^(\d{4})([+-])([A-Z]+)$/.exec(raw);
    if (bulk) {
      const kind = bulk[2] === "+" ? "add" : "remove";
      for (const courier of bulk[3]) actions.push({ kind, unit: bulk[1], courier });
      seen.push({ kind, unit: bulk[1], codes: bulk[3] });
      continue;
    }

    return {
      ok: false,
      error: `"${raw}" is not something this code can hold. Each part is a unit then -, + or an arrow.`,
    };
  }

  if (checkChars(canonical(id, groupActions(actions))) !== check) {
    return {
      ok: false,
      error: "That code did not check out, so something was mistyped. Compare it to the phone.",
    };
  }

  return { ok: true, id, actions };
}

/**
 * The richer return trip, for the QR scan and the file upload. Carries the
 * whole per-section tally rather than the differences, so the report can also
 * say where each package was counted.
 */
export async function packResult({ id, sections, startedAt, finishedAt, auditor }) {
  const body = {
    v: 2,
    id,
    a: auditor || "",
    b: startedAt || "",
    c: finishedAt || "",
    n: Object.fromEntries(
      Object.entries(sections || {}).map(([key, bag]) => [key, encodeBag(bag)]),
    ),
  };
  const json = encoder.encode(JSON.stringify(body));
  if (!canCompress()) return `0${bytesToBase64url(json)}`;
  return `1${bytesToBase64url(await pipe(json, new CompressionStream("deflate-raw")))}`;
}

export async function unpackResult(blob) {
  const unpacked = await unpackRaw(blob);
  if (unpacked.v !== 2) {
    throw new Error(
      "That result was made by a different version of the walking page. Reload the page on the phone and scan again.",
    );
  }
  return {
    id: unpacked.id,
    auditor: unpacked.a || "",
    startedAt: unpacked.b || "",
    finishedAt: unpacked.c || "",
    sections: Object.fromEntries(
      Object.entries(unpacked.n || {}).map(([key, bag]) => [key, decodeBag(bag)]),
    ),
  };
}

async function unpackRaw(blob) {
  const text = String(blob || "").trim().replace(/^#/, "");
  const marker = text[0];
  const rest = text.slice(1);
  if (marker === "1") {
    if (typeof DecompressionStream !== "function") {
      throw new Error("This browser cannot read a compressed result.");
    }
    return JSON.parse(
      decoder.decode(await pipe(base64urlToBytes(rest), new DecompressionStream("deflate-raw"))),
    );
  }
  if (marker === "0") return JSON.parse(decoder.decode(base64urlToBytes(rest)));
  throw new Error("That is not an audit result.");
}

/** Pool the per-section bags into one unit -> carriers, across the whole room. */
export function poolSections(sections) {
  const out = new Map();
  for (const bag of Object.values(sections || {})) {
    for (const [unit, value] of asMap(bag)) {
      out.set(unit, [...(out.get(unit) || []), ...asCodes(value).split("")]);
    }
  }
  return out;
}

export const _internal = { bytesToBase64url, base64urlToBytes, crc16, checkChars };
