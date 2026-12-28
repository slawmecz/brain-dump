// Files are stored, not compressed: inside the archive they stay readable even without a ZIP tool.

export interface ZipFile {
  name: string;
  data: Uint8Array | string;
}

const encoder = new TextEncoder();

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** MS-DOS time and date: local time, like the clock of whoever unpacks it, from 1980 to 2107. */
function dosTime(date: Date): [time: number, day: number] {
  if (Number.isNaN(date.getTime())) throw new Error("The ZIP file needs a valid date.");
  const year = date.getFullYear();
  const d =
    year < 1980 ? new Date(1980, 0, 1) : year > 2107 ? new Date(2107, 11, 31, 23, 59, 58) : date;
  return [
    (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  ];
}

export function zip(files: ZipFile[], date: Date): Uint8Array<ArrayBuffer> {
  // Without ZIP64, 0xFFFF files and 0xFFFFFFFF bytes are markers, so the limits are one below.
  if (files.length >= 0xffff) {
    throw new Error(`A ZIP file holds at most 65534 files, not ${files.length}.`);
  }
  const [time, day] = dosTime(date);
  const names = new Set<string>();
  let size = 22;
  const entries = files.map(({ name, data }) => {
    if (names.has(name)) throw new Error(`Two files in the ZIP file are named ${name}.`);
    names.add(name);
    const path = encoder.encode(name);
    if (path.length > 0xffff) throw new Error(`The name ${name.slice(0, 40)}... is too long.`);
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    size += 76 + 2 * path.length + bytes.length;
    return { path, bytes, crc: crc32(bytes), offset: 0 };
  });
  if (size > 0xffffffff) throw new Error("The ZIP file would be over 4 GB, too big without ZIP64.");

  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  // The part a local header and a central directory entry share. Fields not set stay 0.
  const header = (at: number, entry: (typeof entries)[number]) => {
    view.setUint16(at, 10, true); // version 1.0 is enough to read a stored file
    view.setUint16(at + 2, 0x0800, true); // names are UTF-8
    view.setUint16(at + 6, time, true);
    view.setUint16(at + 8, day, true);
    view.setUint32(at + 10, entry.crc, true);
    view.setUint32(at + 14, entry.bytes.length, true);
    view.setUint32(at + 18, entry.bytes.length, true);
    view.setUint16(at + 22, entry.path.length, true);
  };

  let at = 0;
  for (const entry of entries) {
    entry.offset = at;
    view.setUint32(at, 0x04034b50, true);
    header(at + 4, entry);
    out.set(entry.path, at + 30);
    out.set(entry.bytes, at + 30 + entry.path.length);
    at += 30 + entry.path.length + entry.bytes.length;
  }
  const directory = at;
  for (const entry of entries) {
    view.setUint32(at, 0x02014b50, true);
    view.setUint16(at + 4, 20, true); // made by version 2.0 on MS-DOS: no Unix permissions
    header(at + 6, entry);
    view.setUint32(at + 42, entry.offset, true);
    out.set(entry.path, at + 46);
    at += 46 + entry.path.length;
  }
  view.setUint32(at, 0x06054b50, true);
  view.setUint16(at + 8, entries.length, true);
  view.setUint16(at + 10, entries.length, true);
  view.setUint32(at + 12, at - directory, true);
  view.setUint32(at + 16, directory, true);
  return out;
}
