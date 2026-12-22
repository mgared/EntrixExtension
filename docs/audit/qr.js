// QR codes, in both directions.
//
// The encoder is loaded up front: the desk page draws a code as soon as the
// export is read. The decoder is 250 KB and only two of the three return
// paths need it, so it is pulled in on demand rather than on page load.

import qrcode from "./vendor/qrcode-generator.js";

/**
 * Encode text into a module matrix.
 *
 * Version 0 asks the library for the smallest size that fits. Error
 * correction defaults to M, which is the usual trade for something read off
 * a screen at arm's length: it recovers from a fair amount of glare and
 * camera blur without inflating the code much.
 */
export function encodeQr(text, { ecc = "M" } = {}) {
  const qr = qrcode(0, ecc);
  qr.addData(String(text), "Byte");
  qr.make();
  const size = qr.getModuleCount();
  return {
    size,
    // Module count is 17 + 4 x version, so the version falls out of it.
    version: (size - 17) / 4,
    dark: (row, col) => qr.isDark(row, col),
  };
}

/**
 * Draw a code as SVG.
 *
 * SVG rather than canvas because it stays crisp at whatever size the page
 * gives it, and because the same markup prints cleanly. The quiet zone is
 * four modules, which the spec requires and scanners genuinely rely on.
 */
export function qrSvg(text, { ecc = "M", margin = 4, title = "" } = {}) {
  const code = encodeQr(text, { ecc });
  const { size, version } = code;
  const span = size + margin * 2;

  // One path for every dark module. Runs of adjacent modules are merged
  // along each row, which cuts the markup roughly in half.
  const parts = [];
  for (let row = 0; row < size; row += 1) {
    let runStart = -1;
    for (let col = 0; col <= size; col += 1) {
      const dark = col < size && code.dark(row, col);
      if (dark && runStart < 0) runStart = col;
      if (!dark && runStart >= 0) {
        parts.push(`M${runStart + margin} ${row + margin}h${col - runStart}v1h-${col - runStart}z`);
        runStart = -1;
      }
    }
  }

  return {
    version,
    size,
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${span} ${span}" ` +
      `shape-rendering="crispEdges" role="img"${title ? ` aria-label="${title}"` : ' aria-hidden="true"'}>` +
      `<rect width="${span}" height="${span}" fill="#ffffff"/>` +
      `<path d="${parts.join("")}" fill="#000000"/>` +
      `</svg>`,
  };
}

/**
 * Render a code to RGBA pixels. Used by the tests to prove a real decoder can
 * read what the encoder produced, and by the phone when it saves the result
 * as an image to send through Connecteam.
 */
export function qrPixels(text, { ecc = "M", margin = 4, scale = 4 } = {}) {
  const code = encodeQr(text, { ecc });
  const span = (code.size + margin * 2) * scale;
  const data = new Uint8ClampedArray(span * span * 4).fill(255);
  for (let row = 0; row < code.size; row += 1) {
    for (let col = 0; col < code.size; col += 1) {
      if (!code.dark(row, col)) continue;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          const x = (col + margin) * scale + dx;
          const y = (row + margin) * scale + dy;
          const at = (y * span + x) * 4;
          data[at] = 0;
          data[at + 1] = 0;
          data[at + 2] = 0;
        }
      }
    }
  }
  return { data, width: span, height: span };
}

/**
 * Round a wanted pixel width to a whole number of pixels per module.
 *
 * A code displayed at, say, 720px when it is 101 modules across puts every
 * module edge at 7.129px, so edges land mid-pixel and the run lengths a
 * scanner measures come out uneven. Snapping to 707px makes every module
 * exactly 7px. A phone camera photographing a monitor is forgiving enough
 * either way, but this costs nothing and is sharper for the webcam path,
 * where the image is read back pixel for pixel.
 */
export function snapQrWidth(moduleSpan, wantedPx, { min = 3 } = {}) {
  const perModule = Math.max(min, Math.round(wantedPx / moduleSpan));
  return perModule * moduleSpan;
}

let decoderPromise = null;

/** Pull in the decoder the first time a scan or a photo needs it. */
export function loadDecoder() {
  if (!decoderPromise) decoderPromise = import("./vendor/jsqr.js").then((m) => m.default);
  return decoderPromise;
}

/**
 * Read a code out of RGBA pixels, or null if there is none to find.
 *
 * `attemptBoth` lets the decoder try the inverted image too, which is what
 * rescues a photo of a dark-mode phone screen.
 */
export async function decodeQr(data, width, height) {
  const jsQR = await loadDecoder();
  const found = jsQR(data, width, height, { inversionAttempts: "attemptBoth" });
  return found?.data ?? null;
}
