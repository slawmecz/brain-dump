import { describe, expect, it } from "vitest";
import { unpack } from "./test-helpers";
import { crc32, unzip, zip } from "./zip";

const files = [
  { name: "notatka.txt", data: "Dentysta 9:00\n" },
  { name: "polskie.txt", data: "Zażółć gęślą jaźń 😀\r\nkoniec" },
  { name: "pusty.txt", data: "" },
  { name: "tabele/bajty.bin", data: Uint8Array.from({ length: 256 }, (_, i) => i) },
];

const bytesOf = (data: string | Uint8Array) =>
  typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);

describe("zip", () => {
  it("makes an archive another tool reads back byte for byte", () => {
    const when = new Date(2027, 0, 4, 13, 30, 10);
    const archive = unpack(zip(files, when));
    expect(archive.names).toEqual(files.map((f) => f.name));
    for (const { name, data } of files) {
      expect(archive.files.get(name)).toEqual(bytesOf(data));
      expect(archive.times.get(name)).toEqual(when);
    }
  });

  it("dates a file from before 1980 on the first day MS-DOS knows", () => {
    const archive = unpack(zip([{ name: "stary.txt", data: "x" }], new Date(1975, 5, 1)));
    expect(archive.times.get("stary.txt")).toEqual(new Date(1980, 0, 1));
  });

  it("stores the files as they are, with UTF-8 names", () => {
    const bytes = zip([{ name: "a.txt", data: "abc" }], new Date(2027, 0, 4));
    const header = new DataView(bytes.buffer);
    expect(header.getUint32(0, true)).toBe(0x04034b50);
    expect(header.getUint16(6, true)).toBe(0x0800);
    expect(header.getUint16(8, true)).toBe(0); // no compression
    expect(Buffer.from(bytes.subarray(35, 38)).toString()).toBe("abc");
  });

  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("refuses what a ZIP file without ZIP64 can't hold, and repeated names", () => {
    const many = Array.from({ length: 65_535 }, (_, i) => ({ name: `${i}.txt`, data: "" }));
    expect(() => zip(many, new Date())).toThrow("at most 65534 files");
    expect(zip(many.slice(1), new Date()).length).toBeGreaterThan(0);
    const twice = [
      { name: "a.txt", data: "1" },
      { name: "a.txt", data: "2" },
    ];
    expect(() => zip(twice, new Date())).toThrow("named a.txt");
  });
});

describe("unzip", () => {
  it("reads back what zip wrote, byte for byte", () => {
    const back = unzip(zip(files, new Date(2027, 0, 4)));
    expect([...back.keys()]).toEqual(files.map((f) => f.name));
    for (const { name, data } of files) expect(Buffer.from(back.get(name)!)).toEqual(bytesOf(data));
  });

  it("notices a changed byte, a missing end and compressed files", () => {
    const bytes = zip([{ name: "a.txt", data: "abc" }], new Date(2027, 0, 4));
    const changed = bytes.slice();
    changed[36] ^= 1; // the "b" of abc
    expect(() => unzip(changed)).toThrow("damaged: a.txt");
    expect(() => unzip(bytes.subarray(0, bytes.length - 4))).toThrow("not a ZIP file");

    const packed = bytes.slice();
    const view = new DataView(packed.buffer);
    view.setUint16(8, 8, true); // deflate, in the file's own header
    view.setUint16(view.getUint32(packed.length - 6, true) + 10, 8, true); // and in the list
    expect(() => unzip(packed)).toThrow("a.txt is compressed");
  });
});
