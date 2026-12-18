/**
 * Pure TypeScript ISO 18004 QR Code Generator (SVG + Data URI) & UPI Helpers.
 * Zero external dependencies — works identically offline in Electron, Chrome,
 * SSR, and print popups with crisp vector output.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecCount: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEC(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], factor);
      }
    }
  }
  return res.slice(data.length);
}

type VersionSpecM = {
  version: number;
  size: number;
  maxBytes: number;
  totalDataBytes: number;
  ecPerBlock: number;
  blocks: Array<{ count: number; dataCount: number }>;
  align: number[];
};

// ISO 18004 ECC Level M parameters for Versions 1..12 (up to ~287 bytes in byte mode)
const VERSION_SPECS_M: VersionSpecM[] = [
  { version: 1, size: 21, maxBytes: 14, totalDataBytes: 16, ecPerBlock: 10, blocks: [{ count: 1, dataCount: 16 }], align: [] },
  { version: 2, size: 25, maxBytes: 26, totalDataBytes: 28, ecPerBlock: 16, blocks: [{ count: 1, dataCount: 28 }], align: [6, 18] },
  { version: 3, size: 29, maxBytes: 42, totalDataBytes: 44, ecPerBlock: 26, blocks: [{ count: 1, dataCount: 44 }], align: [6, 22] },
  { version: 4, size: 33, maxBytes: 62, totalDataBytes: 64, ecPerBlock: 18, blocks: [{ count: 2, dataCount: 32 }], align: [6, 26] },
  { version: 5, size: 37, maxBytes: 84, totalDataBytes: 86, ecPerBlock: 24, blocks: [{ count: 2, dataCount: 43 }], align: [6, 30] },
  { version: 6, size: 41, maxBytes: 106, totalDataBytes: 108, ecPerBlock: 16, blocks: [{ count: 4, dataCount: 27 }], align: [6, 34] },
  { version: 7, size: 45, maxBytes: 122, totalDataBytes: 124, ecPerBlock: 18, blocks: [{ count: 4, dataCount: 31 }], align: [6, 22, 38] },
  {
    version: 8,
    size: 49,
    maxBytes: 152,
    totalDataBytes: 154,
    ecPerBlock: 22,
    blocks: [{ count: 2, dataCount: 38 }, { count: 2, dataCount: 39 }],
    align: [6, 24, 42],
  },
  {
    version: 9,
    size: 53,
    maxBytes: 180,
    totalDataBytes: 182,
    ecPerBlock: 22,
    blocks: [{ count: 3, dataCount: 36 }, { count: 2, dataCount: 37 }],
    align: [6, 26, 46],
  },
  {
    version: 10,
    size: 57,
    maxBytes: 213,
    totalDataBytes: 216,
    ecPerBlock: 26,
    blocks: [{ count: 4, dataCount: 43 }, { count: 1, dataCount: 44 }],
    align: [6, 28, 50],
  },
  {
    version: 11,
    size: 61,
    maxBytes: 251,
    totalDataBytes: 254,
    ecPerBlock: 30,
    blocks: [{ count: 1, dataCount: 50 }, { count: 4, dataCount: 51 }],
    align: [6, 30, 54],
  },
  {
    version: 12,
    size: 65,
    maxBytes: 287,
    totalDataBytes: 290,
    ecPerBlock: 22,
    blocks: [{ count: 6, dataCount: 36 }, { count: 2, dataCount: 37 }],
    align: [6, 32, 58],
  },
];

function encodeUtf8Bytes(text: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text);
  }
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return new Uint8Array(bytes);
}

function buildDataCodewords(bytes: Uint8Array, spec: VersionSpecM): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  // Byte mode indicator = 0100
  pushBits(0b0100, 4);
  const countBits = spec.version >= 10 ? 16 : 8;
  pushBits(bytes.length, countBits);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

  const capacityBits = spec.totalDataBytes * 8;
  const term = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(spec.totalDataBytes);
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i + b];
    codewords[i / 8] = v;
  }

  let padToggle = 0;
  for (let idx = bits.length / 8; idx < spec.totalDataBytes; idx++) {
    codewords[idx] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }
  return codewords;
}

function interleaveBlocks(codewords: Uint8Array, spec: VersionSpecM): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (const grp of spec.blocks) {
    for (let i = 0; i < grp.count; i++) {
      const slice = codewords.slice(offset, offset + grp.dataCount);
      offset += grp.dataCount;
      dataBlocks.push(slice);
      ecBlocks.push(rsComputeEC(slice, spec.ecPerBlock));
    }
  }

  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const out: number[] = [];

  for (let col = 0; col < maxDataLen; col++) {
    for (const blk of dataBlocks) {
      if (col < blk.length) out.push(blk[col]);
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (const ec of ecBlocks) {
      out.push(ec[col]);
    }
  }
  return new Uint8Array(out);
}

function bchFormatBits(ecBits2: number, maskPattern: number): number {
  const data = ((ecBits2 & 0x3) << 3) | (maskPattern & 0x7);
  let d = data << 10;
  const poly = 0x537;
  for (let bit = 14; bit >= 10; bit--) {
    if ((d >> bit) & 1) d ^= poly << (bit - 10);
  }
  return ((data << 10) | d) ^ 0x5412;
}

function bchVersionBits(version: number): number {
  let d = version << 12;
  const poly = 0x1f25;
  for (let bit = 17; bit >= 12; bit--) {
    if ((d >> bit) & 1) d ^= poly << (bit - 12);
  }
  return (version << 12) | d;
}

function createFunctionMatrix(spec: VersionSpecM): {
  modules: Uint8Array;
  isFunction: Uint8Array;
} {
  const n = spec.size;
  const modules = new Uint8Array(n * n);
  const isFunction = new Uint8Array(n * n);

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    modules[r * n + c] = dark ? 1 : 0;
    isFunction[r * n + c] = 1;
  };

  const drawFinder = (top: number, left: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
        const inFinder = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const dark =
          inFinder &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setFn(rr, cc, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = spec.align;
  for (const rCenter of centers) {
    for (const cCenter of centers) {
      const overlapsTopLeft = rCenter <= 8 && cCenter <= 8;
      const overlapsTopRight = rCenter <= 8 && cCenter >= n - 9;
      const overlapsBottomLeft = rCenter >= n - 9 && cCenter <= 8;
      if (overlapsTopLeft || overlapsTopRight || overlapsBottomLeft) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFn(rCenter + dr, cCenter + dc, dark);
        }
      }
    }
  }

  // Dark module
  setFn(4 * spec.version + 9, 8, true);

  // Reserve format info zones
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      setFn(8, i, false);
      setFn(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFn(8, n - 1 - i, false);
    if (i < 7) setFn(n - 1 - i, 8, false);
  }

  // Version info for versions >= 7
  if (spec.version >= 7) {
    const vBits = bchVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const dark = ((vBits >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = (i % 3) + n - 11;
      setFn(a, b, dark);
      setFn(b, a, dark);
    }
  }

  return { modules, isFunction };
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function applyFormatBits(modules: Uint8Array, n: number, maskPattern: number) {
  // ECC Level M indicator bits = 00
  const fmt = bchFormatBits(0b00, maskPattern);
  for (let i = 0; i < 15; i++) {
    const dark = ((fmt >> i) & 1) === 1 ? 1 : 0;
    if (i < 6) modules[8 * n + i] = dark;
    else if (i < 8) modules[8 * n + (i + 1)] = dark;
    else modules[8 * n + (n - 15 + i)] = dark;

    if (i < 8) modules[(n - 1 - i) * n + 8] = dark;
    else if (i < 9) modules[7 * n + 8] = dark;
    else modules[(14 - i) * n + 8] = dark;
  }
}

function computePenalty(modules: Uint8Array, n: number): number {
  let penalty = 0;

  // Rule 1: adjacent same color >= 5
  for (let r = 0; r < n; r++) {
    let runColor = modules[r * n];
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      const v = modules[r * n + c];
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < n; c++) {
    let runColor = modules[c];
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      const v = modules[r * n + c];
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = modules[r * n + c];
      if (
        v === modules[r * n + c + 1] &&
        v === modules[(r + 1) * n + c] &&
        v === modules[(r + 1) * n + c + 1]
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 3: finder-like patterns 1011101 + 4 zeros before or after
  const isPatA = (arr: number[]) =>
    arr[0] === 0 && arr[1] === 0 && arr[2] === 0 && arr[3] === 0 &&
    arr[4] === 1 && arr[5] === 0 && arr[6] === 1 && arr[7] === 1 &&
    arr[8] === 1 && arr[9] === 0 && arr[10] === 1;
  const isPatB = (arr: number[]) =>
    arr[0] === 1 && arr[1] === 0 && arr[2] === 1 && arr[3] === 1 &&
    arr[4] === 1 && arr[5] === 0 && arr[6] === 1 && arr[7] === 0 &&
    arr[8] === 0 && arr[9] === 0 && arr[10] === 0;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c <= n - 11; c++) {
      const win: number[] = [];
      for (let k = 0; k < 11; k++) win.push(modules[r * n + c + k]);
      if (isPatA(win) || isPatB(win)) penalty += 40;
    }
  }
  for (let c = 0; c < n; c++) {
    for (let r = 0; r <= n - 11; r++) {
      const win: number[] = [];
      for (let k = 0; k < 11; k++) win.push(modules[(r + k) * n + c]);
      if (isPatA(win) || isPatB(win)) penalty += 40;
    }
  }

  // Rule 4: dark ratio
  let darkCount = 0;
  for (let i = 0; i < modules.length; i++) darkCount += modules[i];
  const pct = (darkCount * 100) / (n * n);
  const k = Math.min(Math.abs(Math.floor(pct / 5) * 5 - 50), Math.abs(Math.ceil(pct / 5) * 5 - 50));
  penalty += (k / 5) * 10;

  return penalty;
}

export type QrMatrix = {
  version: number;
  size: number;
  modules: Uint8Array;
};

/**
 * Generate a scannable ISO 18004 QR Code matrix for arbitrary UTF-8 payloads.
 */
export function encodeQrMatrix(text: string): QrMatrix {
  const utf8 = encodeUtf8Bytes(text);
  const spec = VERSION_SPECS_M.find((s) => utf8.length <= s.maxBytes);
  if (!spec) {
    throw new Error(`QR payload too long (${utf8.length} bytes, max 287 bytes)`);
  }

  const dataCodewords = buildDataCodewords(utf8, spec);
  const allBytes = interleaveBlocks(dataCodewords, spec);
  const totalBits = allBytes.length * 8;
  const { modules: baseModules, isFunction } = createFunctionMatrix(spec);
  const n = spec.size;

  // Zigzag module placement (unmasked)
  const rawModules = new Uint8Array(baseModules);
  let bitIndex = 0;
  let goingUp = true;

  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const row = goingUp ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (isFunction[row * n + c]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          bit = (allBytes[bitIndex >> 3] >> (7 - (bitIndex & 7))) & 1;
          bitIndex++;
        }
        rawModules[row * n + c] = bit;
      }
    }
    goingUp = !goingUp;
  }

  let bestPenalty = Infinity;
  let bestModules = rawModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = new Uint8Array(rawModules);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!isFunction[r * n + c] && maskBit(mask, r, c)) {
          candidate[r * n + c] ^= 1;
        }
      }
    }
    applyFormatBits(candidate, n, mask);
    const p = computePenalty(candidate, n);
    if (p < bestPenalty) {
      bestPenalty = p;
      bestModules = candidate;
    }
  }

  return { version: spec.version, size: n, modules: bestModules };
}

export type QrSvgOptions = {
  size?: number;
  quietZone?: number;
  fgColor?: string;
  bgColor?: string;
  label?: string;
};

/**
 * Render an inline crisp-edge `<svg>` QR code with a white quiet zone.
 */
export function renderQrSvg(text: string, opts: QrSvgOptions = {}): string {
  const { size = 112, quietZone = 3, fgColor = "#000000", bgColor = "#ffffff", label } = opts;
  const matrix = encodeQrMatrix(text);
  const total = matrix.size + quietZone * 2;
  let path = "";
  for (let r = 0; r < matrix.size; r++) {
    for (let c = 0; c < matrix.size; c++) {
      if (matrix.modules[r * matrix.size + c]) {
        path += `M${c + quietZone},${r + quietZone}h1v1h-1z`;
      }
    }
  }
  const aria = label ? ` role="img" aria-label="${label.replace(/"/g, "&quot;")}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges"${aria} style="display:block;background:${bgColor};max-width:100%;height:auto;"><rect width="${total}" height="${total}" fill="${bgColor}"/><path d="${path}" fill="${fgColor}"/></svg>`;
}

export function renderQrDataUri(text: string, opts: QrSvgOptions = {}): string {
  const svg = renderQrSvg(text, opts);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ─── UPI Helpers ──────────────────────────────────────────────────────────────

const UPI_REGEX = /^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9]{2,}$/;

export function isValidUpiId(upiId: string | undefined | null): boolean {
  if (!upiId) return false;
  return UPI_REGEX.test(upiId.trim());
}

export type UpiUriParams = {
  upiId: string;
  payeeName: string;
  amount: number;
  invoiceNo?: string;
  note?: string;
};

/**
 * Build a spec-compliant dynamic UPI payment URI (`upi://pay?pa=...&pn=...&am=...&cu=INR&tn=...`).
 * Uses `encodeURIComponent` so spaces become `%20` (required by BHIM/GPay/PhonePe/Paytm apps).
 */
export function buildUpiPaymentUri(params: UpiUriParams): string | null {
  const pa = params.upiId.trim();
  if (!isValidUpiId(pa)) return null;
  const amount = Number(params.amount);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const pn = (params.payeeName || "Store").trim().slice(0, 80);
  const tnRaw = params.note?.trim() || (params.invoiceNo ? `Invoice ${params.invoiceNo}` : "Medical Bill");
  const tn = tnRaw.slice(0, 80);

  return (
    `upi://pay?pa=${encodeURIComponent(pa)}` +
    `&pn=${encodeURIComponent(pn)}` +
    `&am=${amount.toFixed(2)}` +
    `&cu=INR` +
    `&tn=${encodeURIComponent(tn)}`
  );
}
