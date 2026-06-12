/**
 * T060 — a dependency-free QR-code SVG generator for the certificate verify link
 * (US5/FR-024, plan R6). No raster lib, no browser, no runtime dependency — a compact
 * but genuine QR encoder (byte mode, error-correction level L, automatic version 1–10)
 * that renders the verify URL as a scannable `<svg>` of black/white modules. Deterministic
 * for a fixed input (fixed mask 0), so the issuance response + tests reproduce it exactly.
 *
 * The implementation follows ISO/IEC 18004 for the subset needed to encode a short URL:
 * byte-mode segment, Reed–Solomon ECC, the standard function patterns (finders, timing,
 * alignment, format info), and a single fixed mask. It is intentionally minimal — it does
 * not pick the optimal mask — which is valid (any of the 8 masks produces a scannable
 * code; a fixed choice keeps the output deterministic).
 */

// --- Galois field GF(256) for Reed–Solomon -----------------------------------
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255] as number;
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[((GF_LOG[a] as number) + (GF_LOG[b] as number)) % 255] as number;
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j] as number) ^ gfMul(poly[j] as number, GF_EXP[i] as number);
      next[j + 1] = (next[j + 1] as number) ^ (poly[j] as number);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], ecLen: number): number[] {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Array<number>(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ (res[0] as number);
    res.shift();
    res.push(0);
    if (factor !== 0) {
      for (let i = 0; i < gen.length; i += 1) {
        res[i] = (res[i] as number) ^ gfMul(gen[i] as number, factor);
      }
    }
  }
  return res;
}

// --- Capacity tables (byte mode, ECC level L), versions 1..10 ----------------
// [version]: { totalCodewords, ecPerBlock, blocks } — single-block group (v1..10, L).
const VERSION_INFO: { dataCodewords: number; ecPerBlock: number; blocks: number }[] = [
  { dataCodewords: 19, ecPerBlock: 7, blocks: 1 }, // v1
  { dataCodewords: 34, ecPerBlock: 10, blocks: 1 }, // v2
  { dataCodewords: 55, ecPerBlock: 15, blocks: 1 }, // v3
  { dataCodewords: 80, ecPerBlock: 20, blocks: 1 }, // v4
  { dataCodewords: 108, ecPerBlock: 26, blocks: 1 }, // v5
  { dataCodewords: 136, ecPerBlock: 18, blocks: 2 }, // v6
  { dataCodewords: 156, ecPerBlock: 20, blocks: 2 }, // v7
  { dataCodewords: 194, ecPerBlock: 24, blocks: 2 }, // v8
  { dataCodewords: 232, ecPerBlock: 30, blocks: 2 }, // v9
  { dataCodewords: 274, ecPerBlock: 18, blocks: 4 }, // v10
];

function chooseVersion(byteLen: number): number {
  // Byte-mode overhead: 4-bit mode + length (8 bits for v1–9, 16 for v10) + 4-bit terminator.
  for (let v = 1; v <= VERSION_INFO.length; v += 1) {
    const lenBits = v <= 9 ? 8 : 16;
    const neededBits = 4 + lenBits + byteLen * 8;
    const capacityBits = (VERSION_INFO[v - 1] as { dataCodewords: number }).dataCodewords * 8;
    if (neededBits + 4 <= capacityBits) return v;
  }
  throw new Error('certificate-qr: verify URL too long for v1–10 QR');
}

// --- Bit buffer --------------------------------------------------------------
class BitBuffer {
  private readonly bits: number[] = [];
  put(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i -= 1) this.bits.push((value >>> i) & 1);
  }
  get length(): number {
    return this.bits.length;
  }
  toBytes(): number[] {
    const bytes: number[] = [];
    for (let i = 0; i < this.bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j += 1) b = (b << 1) | (this.bits[i + j] ?? 0);
      bytes.push(b);
    }
    return bytes;
  }
}

function encodeData(text: string, version: number): number[] {
  const bytes = [...new TextEncoder().encode(text)];
  const info = VERSION_INFO[version - 1] as { dataCodewords: number };
  const lenBits = version <= 9 ? 8 : 16;
  const buf = new BitBuffer();
  buf.put(0b0100, 4); // byte mode
  buf.put(bytes.length, lenBits);
  for (const b of bytes) buf.put(b, 8);
  // Terminator + pad to byte boundary.
  const capacityBits = info.dataCodewords * 8;
  const remaining = capacityBits - buf.length;
  buf.put(0, Math.min(4, remaining));
  while (buf.length % 8 !== 0) buf.put(0, 1);
  const data = buf.toBytes();
  // Pad bytes 0xEC, 0x11 alternating.
  const pad = [0xec, 0x11];
  let pi = 0;
  while (data.length < info.dataCodewords) {
    data.push(pad[pi % 2] as number);
    pi += 1;
  }
  return data;
}

/** Interleave data + EC codewords across blocks (single group, v1–10, L). */
function buildCodewords(text: string, version: number): number[] {
  const info = VERSION_INFO[version - 1] as {
    dataCodewords: number;
    ecPerBlock: number;
    blocks: number;
  };
  const allData = encodeData(text, version);
  const perBlock = Math.floor(info.dataCodewords / info.blocks);
  const blocksData: number[][] = [];
  const blocksEc: number[][] = [];
  let offset = 0;
  for (let b = 0; b < info.blocks; b += 1) {
    // Distribute any remainder to the last blocks.
    const size = perBlock + (b >= info.blocks - (info.dataCodewords % info.blocks) ? 1 : 0);
    const chunk = allData.slice(offset, offset + size);
    offset += size;
    blocksData.push(chunk);
    blocksEc.push(rsEncode(chunk, info.ecPerBlock));
  }
  const result: number[] = [];
  const maxData = Math.max(...blocksData.map((b) => b.length));
  for (let i = 0; i < maxData; i += 1) {
    for (const block of blocksData) if (i < block.length) result.push(block[i] as number);
  }
  for (let i = 0; i < info.ecPerBlock; i += 1) {
    for (const block of blocksEc) result.push(block[i] as number);
  }
  return result;
}

// --- Matrix construction -----------------------------------------------------
function sizeForVersion(version: number): number {
  return version * 4 + 17;
}

// Alignment-pattern centre coordinates per version (v1 has none).
const ALIGN_POS: number[][] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

interface Cell {
  dark: boolean;
  reserved: boolean;
}

function buildMatrix(text: string, version: number): boolean[][] {
  const size = sizeForVersion(version);
  const grid: Cell[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => ({ dark: false, reserved: false })),
  );

  const setF = (r: number, c: number, dark: boolean): void => {
    const row = grid[r];
    if (row === undefined) return;
    const cell = row[c];
    if (cell === undefined) return;
    cell.dark = dark;
    cell.reserved = true;
  };

  // Finder pattern at (r,c) top-left.
  const placeFinder = (r0: number, c0: number): void => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inRing =
          (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
          (c >= 0 && c <= 6 && (r === 0 || r === 6));
        const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setF(rr, cc, inRing || inCore);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns.
  for (let i = 8; i < size - 8; i += 1) {
    setF(6, i, i % 2 === 0);
    setF(i, 6, i % 2 === 0);
  }

  // Alignment patterns.
  const centres = ALIGN_POS[version - 1] as number[];
  for (const r of centres) {
    for (const c of centres) {
      // Skip those overlapping finders.
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) {
        continue;
      }
      const isFinder =
        (r <= 8 && c <= 8) ||
        (r <= 8 && c >= size - 9) ||
        (r >= size - 9 && c <= 8);
      if (isFinder) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const ring = Math.max(Math.abs(dr), Math.abs(dc));
          setF(r + dr, c + dc, ring === 2 || ring === 0);
        }
      }
    }
  }

  // Dark module + reserve format-info areas.
  setF(size - 8, 8, true);
  const reserve = (r: number, c: number): void => {
    const cell = grid[r]?.[c];
    if (cell !== undefined) cell.reserved = true;
  };
  for (let i = 0; i < 9; i += 1) {
    reserve(8, i);
    reserve(i, 8);
  }
  for (let i = 0; i < 8; i += 1) {
    reserve(8, size - 1 - i);
    reserve(size - 1 - i, 8);
  }

  // Place data bits with the standard zig-zag, applying fixed mask 0 (i+j even).
  const codewords = buildCodewords(text, version);
  const bitstream: number[] = [];
  for (const byte of codewords) for (let b = 7; b >= 0; b -= 1) bitstream.push((byte >> b) & 1);

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    const c0 = col === 6 ? col - 1 : col; // skip the timing column
    for (let i = 0; i < size; i += 1) {
      const row = upward ? size - 1 - i : i;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = c0 - dc;
        const cell = grid[row]?.[c];
        if (cell === undefined || cell.reserved) continue;
        let dark = bitIdx < bitstream.length ? bitstream[bitIdx] === 1 : false;
        bitIdx += 1;
        if ((row + c) % 2 === 0) dark = !dark; // mask 0
        cell.dark = dark;
      }
    }
    upward = !upward;
  }

  // Format information (ECC level L = 01, mask 0 = 000) → 15-bit string.
  writeFormatInfo(grid, size);

  return grid.map((row) => row.map((cell) => cell.dark));
}

function writeFormatInfo(grid: Cell[][], size: number): void {
  // ECC L (01) + mask 0 (000) = data bits 01000; BCH-encoded + XOR mask 101010000010010.
  const formatBits = 0b01000;
  let bch = formatBits << 10;
  const g = 0b10100110111;
  for (let i = 14; i >= 10; i -= 1) {
    if ((bch >> i) & 1) bch ^= g << (i - 10);
  }
  const format = ((formatBits << 10) | bch) ^ 0b101010000010010;
  const bits: number[] = [];
  for (let i = 14; i >= 0; i -= 1) bits.push((format >> i) & 1);

  const set = (r: number, c: number, v: number): void => {
    const cell = grid[r]?.[c];
    if (cell !== undefined) {
      cell.dark = v === 1;
      cell.reserved = true;
    }
  };
  // Around the top-left finder.
  let idx = 0;
  for (let i = 0; i <= 5; i += 1) set(8, i, bits[idx++] as number);
  set(8, 7, bits[idx++] as number);
  set(8, 8, bits[idx++] as number);
  set(7, 8, bits[idx++] as number);
  for (let i = 9; i <= 14; i += 1) set(14 - i, 8, bits[idx++] as number);
  // The mirrored copy.
  idx = 0;
  for (let i = 0; i <= 7; i += 1) set(size - 1 - i, 8, bits[idx++] as number);
  for (let i = 8; i <= 14; i += 1) set(8, size - 15 + i, bits[idx++] as number);
}

/** Render a QR encoding of `text` to an SVG string (deterministic). */
export function qrSvg(text: string, options: { scale?: number; quietZone?: number } = {}): string {
  const scale = options.scale ?? 4;
  const quiet = options.quietZone ?? 4;
  const version = chooseVersion(new TextEncoder().encode(text).length);
  const matrix = buildMatrix(text, version);
  const n = matrix.length;
  const dim = (n + quiet * 2) * scale;

  const rects: string[] = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (matrix[r]?.[c] === true) {
        const x = (c + quiet) * scale;
        const y = (r + quiet) * scale;
        rects.push(`<rect x="${x}" y="${y}" width="${scale}" height="${scale}"/>`);
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" ` +
    `viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges" role="img" ` +
    `aria-label="Certificate verification QR code">` +
    `<rect width="${dim}" height="${dim}" fill="#ffffff"/>` +
    `<g fill="#000000">${rects.join('')}</g>` +
    `</svg>`
  );
}
