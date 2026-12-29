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

const decoder = new TextDecoder();

/**
 * The files of an archive this module wrote, or of any other whose files are stored. Every file
 * is checked against its CRC, so a damaged copy is noticed. Compressed files are refused.
 */
export function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const damaged = (what: string) => new Error(`The ZIP file is damaged: ${what}.`);
  // The end record is last; only a comment of at most 64 KB may follow it.
  const last = bytes.length - 22;
  let end = last;
  while (end >= 0 && last - end <= 0xffff && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || last - end > 0xffff)
    throw new Error("This is not a ZIP file, or its end is missing.");

  const files = new Map<string, Uint8Array>();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50)
      throw damaged("its list of files");
    const nameLength = view.getUint16(at + 28, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (view.getUint16(at + 10, true) !== 0) {
      throw new Error(`${name} is compressed in the ZIP file; only stored files can be read.`);
    }
    const local = view.getUint32(at + 42, true);
    if (local + 30 > end || view.getUint32(local, true) !== 0x04034b50) throw damaged(name);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const size = view.getUint32(at + 20, true);
    const data = bytes.subarray(start, start + size);
    if (data.length !== size || crc32(data) !== view.getUint32(at + 16, true)) throw damaged(name);
    if (files.has(name)) throw damaged(`${name} is in it twice`);
    files.set(name, data);
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}
