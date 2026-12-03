import { inflateRawSync } from "node:zlib";
import { assertSafeRelativePath } from "./paths.ts";

export interface ZipBounds {
  readonly maxEntries: number;
  readonly maxTotalUncompressedBytes: number;
  readonly maxCompressionRatio: number;
}

export const DEFAULT_ZIP_BOUNDS: ZipBounds = {
  maxEntries: 512,
  maxTotalUncompressedBytes: 64 * 1024 * 1024,
  maxCompressionRatio: 100,
};

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LFH_SIGNATURE = 0x04034b50;

/**
 * Zero-dependency bounded PKZIP central-directory reader supporting STORED (0) and DEFLATE (8).
 * Enforces strict entry count, total uncompressed bytes, compression ratio (zip-bomb), and path traversal (zip-slip) guards.
 */
export function readZipEntries(
  zipBytes: Uint8Array,
  bounds: Partial<ZipBounds> = {},
): Map<string, Uint8Array> {
  const limits: ZipBounds = { ...DEFAULT_ZIP_BOUNDS, ...bounds };
  if (zipBytes.byteLength < 22) {
    throw new Error("ZIP archive too small to contain End of Central Directory");
  }

  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);

  // Locate EOCD record scanning backward from end (max comment size 65535).
  const minOffset = Math.max(0, zipBytes.byteLength - 22 - 65535);
  let eocdOffset = -1;
  for (let pos = zipBytes.byteLength - 22; pos >= minOffset; pos--) {
    if (view.getUint32(pos, true) === EOCD_SIGNATURE) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP archive: missing End of Central Directory signature");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (entryCount > limits.maxEntries) {
    throw new Error(`ZIP entry count ${entryCount} exceeds maxEntries limit (${limits.maxEntries})`);
  }
  if (cdOffset + cdSize > zipBytes.byteLength) {
    throw new Error("ZIP Central Directory exceeds archive bounds");
  }

  const entries = new Map<string, Uint8Array>();
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > zipBytes.byteLength || view.getUint32(cursor, true) !== CD_SIGNATURE) {
      throw new Error(`Corrupt ZIP Central Directory header at entry ${i}`);
    }

    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > zipBytes.byteLength) {
      throw new Error("ZIP entry filename exceeds archive bounds");
    }
    const rawName = new TextDecoder("utf-8").decode(zipBytes.subarray(nameStart, nameEnd));
    cursor = nameEnd + extraLen + commentLen;

    // Reject backslash path separators and directory traversals (zip-slip).
    if (rawName.includes("\\") || rawName.startsWith("/") || /^[a-zA-Z]:/.test(rawName)) {
      throw new Error(`Zip-slip unsafe path rejected: ${rawName}`);
    }
    if (rawName.endsWith("/")) {
      // Directory entry: still validate segments for .. traversal.
      const trimmed = rawName.slice(0, -1);
      if (trimmed) assertSafeRelativePath(trimmed);
      continue;
    }
    const safeName = assertSafeRelativePath(rawName);

    // Pre-inflation zip-bomb checks against declared sizes.
    if (uncompressedSize > limits.maxTotalUncompressedBytes) {
      throw new Error(`ZIP entry "${safeName}" exceeds maxTotalUncompressedBytes`);
    }
    if (compressedSize === 0 && uncompressedSize > 0) {
      throw new Error(`ZIP entry "${safeName}" has zero compressed size with non-zero output (zip-bomb)`);
    }
    if (compressedSize > 0 && uncompressedSize / compressedSize > limits.maxCompressionRatio) {
      throw new Error(
        `ZIP entry "${safeName}" compression ratio exceeds limit (${limits.maxCompressionRatio}x)`,
      );
    }

    if (localHeaderOffset + 30 > zipBytes.byteLength || view.getUint32(localHeaderOffset, true) !== LFH_SIGNATURE) {
      throw new Error(`Corrupt ZIP local file header for "${safeName}"`);
    }
    const lfhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lfhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBytes.byteLength) {
      throw new Error(`ZIP entry "${safeName}" compressed data exceeds archive bounds`);
    }

    const compressedSlice = zipBytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (method === 0) {
      data = new Uint8Array(compressedSlice);
    } else if (method === 8) {
      const remainingBudget = limits.maxTotalUncompressedBytes - totalUncompressed;
      const inflated = inflateRawSync(compressedSlice, { maxOutputLength: remainingBudget + 1 });
      if (inflated.byteLength > remainingBudget) {
        throw new Error(`ZIP uncompressed total exceeds maxTotalUncompressedBytes (${limits.maxTotalUncompressedBytes})`);
      }
      if (compressedSize > 0 && inflated.byteLength / compressedSize > limits.maxCompressionRatio) {
        throw new Error(`ZIP entry "${safeName}" actual inflation ratio exceeds limit (${limits.maxCompressionRatio}x)`);
      }
      data = new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${safeName}"`);
    }

    totalUncompressed += data.byteLength;
    if (totalUncompressed > limits.maxTotalUncompressedBytes) {
      throw new Error(`ZIP uncompressed total exceeds maxTotalUncompressedBytes (${limits.maxTotalUncompressedBytes})`);
    }
    entries.set(safeName, data);
  }

  return entries;
}

/**
 * Minimal zero-dep STORED PKZIP builder for deterministic offline fixtures and tests.
 */
export function buildStoredZip(files: Readonly<Record<string, string | Uint8Array>>): Uint8Array {
  const localChunks: Uint8Array[] = [];
  const cdChunks: Uint8Array[] = [];
  let offset = 0;

  const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
  for (const [name, content] of entries) {
    const nameBytes = new TextEncoder().encode(name);
    const dataBytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const crc = crc32(dataBytes);

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, LFH_SIGNATURE, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // STORED
    lv.setUint32(14, crc >>> 0, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);

    localChunks.push(lfh, dataBytes);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, CD_SIGNATURE, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true); // STORED
    cv.setUint32(16, crc >>> 0, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);
    cdChunks.push(cdh);

    offset += lfh.length + dataBytes.length;
  }

  const cdSize = cdChunks.reduce((acc, c) => acc + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, EOCD_SIGNATURE, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of [...localChunks, ...cdChunks, eocd]) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
