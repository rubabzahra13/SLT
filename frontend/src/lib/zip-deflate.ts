/**
 * ZIP writer with DEFLATE via the browser's native CompressionStream.
 * Entries are compressed one at a time so callers can drop raw bytes early.
 * Falls back to STORE where CompressionStream is missing — never throws for that.
 */

import { crc32 } from "@/lib/zip-store";

export type ZipEntryInput = {
  path: string;
  data: Uint8Array;
};

export type PackedZipEntry = {
  path: string;
  /** 0 = STORE, 8 = DEFLATE */
  method: 0 | 8;
  crc: number;
  size: number;
  compressed: Uint8Array;
};

/** DOS epoch — deterministic bytes when no date is given. */
const DEFAULT_MODIFIED_AT = new Date(1980, 0, 1, 0, 0, 0);
const UTF8_NAME_FLAG = 0x0800;

export function canDeflate(): boolean {
  return typeof CompressionStream !== "undefined";
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function packZipEntry(entry: ZipEntryInput): Promise<PackedZipEntry> {
  const crc = crc32(entry.data);
  const size = entry.data.length;
  if (canDeflate() && size > 0) {
    try {
      const compressed = await deflateRaw(entry.data);
      if (compressed.length < size) {
        return { path: entry.path, method: 8, crc, size, compressed };
      }
    } catch {
      // Older engines without "deflate-raw": store instead.
    }
  }
  return { path: entry.path, method: 0, crc, size, compressed: entry.data };
}

function dosDateTime(date: Date): { time: number; day: number } {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  return {
    time:
      (date.getHours() << 11) |
      (date.getMinutes() << 5) |
      Math.floor(date.getSeconds() / 2),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** Assemble a ZIP from already-packed entries into one preallocated buffer. */
export function assembleZip(
  entries: PackedZipEntry[],
  modifiedAt: Date = DEFAULT_MODIFIED_AT
): Uint8Array {
  const encoder = new TextEncoder();
  const names = entries.map((entry) => encoder.encode(entry.path));
  const { time, day } = dosDateTime(modifiedAt);

  let localTotal = 0;
  let centralTotal = 0;
  entries.forEach((entry, i) => {
    localTotal += 30 + names[i].length + entry.compressed.length;
    centralTotal += 46 + names[i].length;
  });

  const out = new Uint8Array(localTotal + centralTotal + 22);
  const view = new DataView(out.buffer);
  const offsets: number[] = [];
  let pos = 0;

  entries.forEach((entry, i) => {
    offsets.push(pos);
    view.setUint32(pos, 0x04034b50, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, UTF8_NAME_FLAG, true);
    view.setUint16(pos + 8, entry.method, true);
    view.setUint16(pos + 10, time, true);
    view.setUint16(pos + 12, day, true);
    view.setUint32(pos + 14, entry.crc, true);
    view.setUint32(pos + 18, entry.compressed.length, true);
    view.setUint32(pos + 22, entry.size, true);
    view.setUint16(pos + 26, names[i].length, true);
    view.setUint16(pos + 28, 0, true);
    out.set(names[i], pos + 30);
    out.set(entry.compressed, pos + 30 + names[i].length);
    pos += 30 + names[i].length + entry.compressed.length;
  });

  const centralStart = pos;
  entries.forEach((entry, i) => {
    view.setUint32(pos, 0x02014b50, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, 20, true);
    view.setUint16(pos + 8, UTF8_NAME_FLAG, true);
    view.setUint16(pos + 10, entry.method, true);
    view.setUint16(pos + 12, time, true);
    view.setUint16(pos + 14, day, true);
    view.setUint32(pos + 16, entry.crc, true);
    view.setUint32(pos + 20, entry.compressed.length, true);
    view.setUint32(pos + 24, entry.size, true);
    view.setUint16(pos + 28, names[i].length, true);
    view.setUint16(pos + 30, 0, true);
    view.setUint16(pos + 32, 0, true);
    view.setUint16(pos + 34, 0, true);
    view.setUint16(pos + 36, 0, true);
    view.setUint32(pos + 38, 0, true);
    view.setUint32(pos + 42, offsets[i], true);
    out.set(names[i], pos + 46);
    pos += 46 + names[i].length;
  });

  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, entries.length, true);
  view.setUint16(pos + 10, entries.length, true);
  view.setUint32(pos + 12, pos - centralStart, true);
  view.setUint32(pos + 16, centralStart, true);
  view.setUint16(pos + 20, 0, true);
  return out;
}

export async function buildZipDeflate(
  entries: ZipEntryInput[],
  modifiedAt?: Date
): Promise<Uint8Array> {
  const packed: PackedZipEntry[] = [];
  for (const entry of entries) {
    packed.push(await packZipEntry(entry));
  }
  return assembleZip(packed, modifiedAt);
}
