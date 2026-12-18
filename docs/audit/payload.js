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
 * Tally format
 *
 * A tally is unit -> count. Written floor by floor, which costs two
 * characters per unit instead of four and keeps the QR small:
 *
 *   2:01x3,06x3,09,16,19x4;3:06x2,08;11:16,27,30x2
 *
 * A bare unit means one package; xN means N of them.
 * ------------------------------------------------------------------ */

const asMap = (tally) => (tally instanceof Map ? tally : new Map(Object.entries(tally || {})));

export function encodeTally(tally) {
  const byFloor = new Map();
  for (const [unit, count] of asMap(tally)) {
    const n = Number(count) || 0;
    if (n <= 0) continue;
    const floor = Number(String(unit).slice(0, 2));
    const number = String(unit).slice(2);
    if (!byFloor.has(floor)) byFloor.set(floor, []);
    byFloor.get(floor).push([number, n]);
  }

  const floors = [...byFloor.keys()].sort((a, b) => a - b);
  return floors
    .map((floor) => {
      const units = byFloor
        .get(floor)
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([number, n]) => (n === 1 ? number : `${number}x${n}`))
        .join(",");
      return `${floor}:${units}`;
    })
    .join(";");
}

export function decodeTally(text) {
  const out = new Map();
  for (const group of String(text || "").split(";")) {
    if (!group.trim()) continue;
    const [floorPart, unitsPart = ""] = group.split(":");
    const floor = Number(floorPart);
    if (!Number.isFinite(floor)) continue;
    for (const entry of unitsPart.split(",")) {
      const m = /^(\d{1,2})(?:x(\d+))?$/.exec(entry.trim());
      if (!m) continue;
      const unit = String(floor).padStart(2, "0") + m[1].padStart(2, "0");
      const n = m[2] ? Number(m[2]) : 1;
      out.set(unit, (out.get(unit) || 0) + n);
    }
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
    v: 1,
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
    e: encodeTally(expected),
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
  if (body.v !== 1) throw new Error("That audit link was made by a different version.");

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
    expected: decodeTally(body.e),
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

const canonical = (id, diffs) =>
  [
    String(id).toUpperCase(),
    ...diffs
      .map(({ unit, delta }) => `${unit}${delta > 0 ? "+" : "-"}${Math.abs(delta)}`)
      .sort(),
  ].join(" ");

/**
 * The typed code. Differences only, which is what keeps it short enough that
 * someone will actually type it:
 *
 *   A7X2 1130-3 0219-1 0512+2 K7M
 *
 * A negative number is in the system but not in the room; a positive one is
 * in the room but not in the system.
 */
export function buildDiffCode(id, diffs) {
  const list = diffs.filter((d) => d.delta !== 0);
  const core = canonical(id, list);
  const body = list.length
    ? list.map(({ unit, delta }) => `${unit}${delta > 0 ? "+" : "-"}${Math.abs(delta)}`).join(" ")
    : "OK";
  return `${String(id).toUpperCase()} ${body} ${checkChars(core)}`;
}

/**
 * Read a code back, rejecting one meant for a different audit and one that
 * has been mistyped. A code that silently produced a plausible but wrong
 * audit record would be worse than no code at all.
 */
export function readDiffCode(text, expectedId) {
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

  const diffs = [];
  for (const token of middle) {
    if (token === "OK" || token === "NONE") continue;
    const m = /^(\d{4})([+-])(\d+)?$/.exec(token);
    if (!m) return { ok: false, error: `"${token}" is not a unit and a count.` };
    const delta = (m[2] === "+" ? 1 : -1) * (m[3] ? Number(m[3]) : 1);
    if (delta === 0) continue;
    diffs.push({ unit: m[1], delta });
  }

  if (checkChars(canonical(id, diffs)) !== check) {
    return {
      ok: false,
      error: "That code did not check out, so something was mistyped. Compare it to the phone.",
    };
  }

  return { ok: true, id, diffs };
}

/**
 * The richer return trip, for the QR scan and the file upload. Carries the
 * whole per-section tally rather than the differences, so the report can also
 * say where each package was counted.
 */
export async function packResult({ id, sections, startedAt, finishedAt, auditor }) {
  const body = {
    v: 1,
    id,
    a: auditor || "",
    b: startedAt || "",
    c: finishedAt || "",
    n: Object.fromEntries(
      Object.entries(sections || {}).map(([key, tally]) => [key, encodeTally(tally)]),
    ),
  };
  const json = encoder.encode(JSON.stringify(body));
  if (!canCompress()) return `0${bytesToBase64url(json)}`;
  return `1${bytesToBase64url(await pipe(json, new CompressionStream("deflate-raw")))}`;
}

export async function unpackResult(blob) {
  const unpacked = await unpackRaw(blob);
  if (unpacked.v !== 1) throw new Error("That result was made by a different version.");
  return {
    id: unpacked.id,
    auditor: unpacked.a || "",
    startedAt: unpacked.b || "",
    finishedAt: unpacked.c || "",
    sections: Object.fromEntries(
      Object.entries(unpacked.n || {}).map(([key, tally]) => [key, decodeTally(tally)]),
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

/** Add up the per-section tallies into one unit -> count. */
export function poolSections(sections) {
  const out = new Map();
  for (const tally of Object.values(sections || {})) {
    for (const [unit, count] of asMap(tally)) {
      out.set(unit, (out.get(unit) || 0) + Number(count || 0));
    }
  }
  return out;
}

export const _internal = { bytesToBase64url, base64urlToBytes, crc16, checkChars };
