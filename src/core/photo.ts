/**
 * Photo uploads, as pure byte handling. Phone photos carry metadata (EXIF), often
 * including the GPS position where they were taken; for someone unhoused that can
 * show where they sleep. So nothing is stored as uploaded: we rebuild the file
 * keeping only what's needed to draw it, and drop every metadata block.
 *
 * - JPEG: keep the image segments (tables, frame, scan data) and the JFIF header;
 *   drop every other APPn segment (EXIF, XMP, ICC, maker notes…) and comments.
 *   The EXIF orientation is read first. If the photo was taken sideways, we write back
 *   a tiny EXIF block of our own holding only that one number, so browsers show it
 *   upright. Nothing else from the original EXIF survives.
 * - PNG: keep only the chunks needed to draw it; drop text, EXIF, time and the rest.
 *
 * Anything that doesn't parse cleanly is refused, never stored as-is.
 */

export const PHOTO_LIMITS = { bytes: 5 * 1024 * 1024, side: 8000, alt: 150 } as const;

export type PhotoType = "image/jpeg" | "image/png";

export interface CleanPhoto {
  bytes: Uint8Array;
  type: PhotoType;
  width: number;
  height: number;
  /** EXIF orientation, 1–8 (1 = as stored). Always 1 for PNG. */
  orientation: number;
}

export type PhotoResult = { ok: true; photo: CleanPhoto } | { ok: false; error: string };

const NOT_A_PHOTO = "That file isn't a JPEG or PNG photo we can read.";

export function cleanPhoto(input: Uint8Array): PhotoResult {
  if (input.length === 0) return { ok: false, error: "Choose a photo first." };
  if (input.length > PHOTO_LIMITS.bytes) {
    return { ok: false, error: "That photo is over 5 MB. Try a smaller one." };
  }
  const photo =
    input[0] === 0xff && input[1] === 0xd8
      ? cleanJpeg(input)
      : startsWith(input, PNG_SIGNATURE)
        ? cleanPng(input)
        : null;
  if (photo === null) return { ok: false, error: NOT_A_PHOTO };
  if (
    photo.width < 1 ||
    photo.height < 1 ||
    photo.width > PHOTO_LIMITS.side ||
    photo.height > PHOTO_LIMITS.side
  ) {
    return { ok: false, error: NOT_A_PHOTO };
  }
  return { ok: true, photo };
}

function startsWith(b: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((v, i) => b[i] === v);
}

const u16be = (b: Uint8Array, i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const u32be = (b: Uint8Array, i: number) =>
  (((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0;

/* ---------- JPEG ---------- */

// Start-of-frame markers carry the image size (not DHT C4, JPG C8, DAC CC).
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function cleanJpeg(b: Uint8Array): CleanPhoto | null {
  const out: Uint8Array[] = [b.subarray(0, 2)]; // SOI
  let i = 2;
  let width = 0;
  let height = 0;
  let orientation = 1;
  let sawScan = false;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    // Fill bytes: any number of 0xFF before the marker.
    while (b[i] === 0xff) i++;
    const marker = b[i];
    if (marker === undefined) return null;
    const start = i - 1;
    i++;
    if (marker === 0xd9) {
      out.push(b.subarray(start, i)); // EOI
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(b.subarray(start, i)); // standalone markers
      continue;
    }
    if (i + 2 > b.length) return null;
    const len = u16be(b, i);
    if (len < 2 || i + len > b.length) return null;
    const segment = b.subarray(start, i + len);
    const body = b.subarray(i + 2, i + len);
    if (marker === 0xda) {
      // Start of scan: the rest of the file is image data (and any later markers
      // inside it are part of the scan). Keep it all, then stop.
      out.push(b.subarray(start));
      sawScan = true;
      break;
    }
    if (marker === 0xe1 && startsWith(body, [0x45, 0x78, 0x69, 0x66, 0, 0])) {
      orientation = exifOrientation(body.subarray(6)) ?? orientation; // "Exif\0\0"
    }
    if (SOF.has(marker)) {
      if (body.length < 5) return null;
      height = u16be(body, 1);
      width = u16be(body, 3);
    }
    const isAppOrComment = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    const isJfif = marker === 0xe0 && startsWith(body, [0x4a, 0x46, 0x49, 0x46, 0]); // "JFIF\0"
    if (!isAppOrComment || isJfif) out.push(segment);
    i += len;
  }
  if (!sawScan || width === 0 || height === 0) return null;
  if (orientation !== 1) {
    // After SOI, and after the JFIF header if there is one.
    const at = out[1] !== undefined && out[1][1] === 0xe0 ? 2 : 1;
    out.splice(at, 0, orientationSegment(orientation));
  }
  return { bytes: concat(out), type: "image/jpeg", width, height, orientation };
}

/** An APP1 EXIF segment with exactly one tag: Orientation. 36 bytes, written by us. */
export function orientationSegment(orientation: number): Uint8Array {
  return new Uint8Array([
    0xff,
    0xe1,
    0x00,
    0x22, // APP1, length 34
    0x45,
    0x78,
    0x69,
    0x66,
    0x00,
    0x00, // "Exif\0\0"
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08, // big-endian TIFF, IFD0 at 8
    0x00,
    0x01, // one entry
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01, // Orientation, SHORT, count 1
    0x00,
    orientation & 0xff,
    0x00,
    0x00, // the value
    0x00,
    0x00,
    0x00,
    0x00, // no next IFD
  ]);
}

/** The Orientation tag (0x0112) from IFD0 of a TIFF/EXIF block, or null. */
function exifOrientation(tiff: Uint8Array): number | null {
  if (tiff.length < 8) return null;
  const little = tiff[0] === 0x49 && tiff[1] === 0x49; // "II"
  const big = tiff[0] === 0x4d && tiff[1] === 0x4d; // "MM"
  if (!little && !big) return null;
  const r16 = (i: number) => (little ? (tiff[i] ?? 0) | ((tiff[i + 1] ?? 0) << 8) : u16be(tiff, i));
  const r32 = (i: number) =>
    little
      ? ((tiff[i] ?? 0) |
          ((tiff[i + 1] ?? 0) << 8) |
          ((tiff[i + 2] ?? 0) << 16) |
          ((tiff[i + 3] ?? 0) << 24)) >>>
        0
      : u32be(tiff, i);
  if (r16(2) !== 42) return null;
  const ifd = r32(4);
  if (ifd + 2 > tiff.length) return null;
  const count = r16(ifd);
  for (let n = 0; n < count; n++) {
    const e = ifd + 2 + n * 12;
    if (e + 12 > tiff.length) return null;
    if (r16(e) === 0x0112) {
      const v = r16(e + 8);
      return v >= 1 && v <= 8 ? v : null;
    }
  }
  return null;
}

/* ---------- PNG ---------- */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
/** Chunks needed to draw the image correctly. Everything else is dropped. */
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "sBIT"]);

function cleanPng(b: Uint8Array): CleanPhoto | null {
  const out: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  let width = 0;
  let height = 0;
  let sawEnd = false;
  let first = true;
  while (i + 12 <= b.length) {
    const len = u32be(b, i);
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    const end = i + 12 + len;
    if (end > b.length || !/^[A-Za-z]{4}$/.test(type)) return null;
    if (first) {
      if (type !== "IHDR" || len < 8) return null;
      width = u32be(b, i + 8);
      height = u32be(b, i + 12);
      first = false;
    }
    if (PNG_KEEP.has(type)) out.push(b.subarray(i, end)); // copied whole, so CRCs stay valid
    i = end;
    if (type === "IEND") {
      sawEnd = true;
      break;
    }
  }
  if (!sawEnd || width === 0 || height === 0) return null;
  return { bytes: concat(out), type: "image/png", width, height, orientation: 1 };
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const result = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    result.set(p, at);
    at += p.length;
  }
  return result;
}

/** The size the photo appears at once upright (orientations 5–8 turn it on its side). */
export function displaySize(p: { width: number; height: number; orientation: number }): {
  width: number;
  height: number;
} {
  return p.orientation >= 5
    ? { width: p.height, height: p.width }
    : { width: p.width, height: p.height };
}
