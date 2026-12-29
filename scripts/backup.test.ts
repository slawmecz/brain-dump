import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  compare,
  folderName,
  fromSql,
  inSteps,
  newestFirst,
  wentDown,
  type Cell,
  type Stored,
  type Summary,
} from "./backup";

const cell = (col: string, value: string, seq: number): Cell => ({
  page: "log",
  row: "2027-01-04",
  col,
  value,
  at: 1_800_000_000_000 + seq,
  seq,
});

function stored(): Stored {
  return {
    seq: 3,
    layout: 1,
    layouts: [{ version: 1, at: 1, body: '{"v":1}' }],
    cells: [cell("note", "Dentysta 9:00", 2), cell("hours", "8", 3)],
    history: [
      { id: 1, ...cell("note", "Dentysta", 1) },
      { id: 2, ...cell("note", "Dentysta 9:00", 2) },
      { id: 3, ...cell("hours", "8", 3) },
    ],
  };
}

describe("compare", () => {
  it("finds nothing when the SQL file holds the same", () => {
    expect(compare(stored(), stored())).toEqual([]);
  });

  it("lets rows change after the copy began, and only then", () => {
    const sql = stored();
    sql.seq = 5;
    sql.cells[1] = cell("hours", "9", 4); // changed later
    sql.history[2] = { id: 3, ...cell("hours", "89", 5) }; // the version grew later
    sql.cells.push(cell("new", "x", 5)); // added later
    sql.layouts.push({ version: 2, at: 2, body: '{"v":1,"fontSize":24}' });
    expect(compare(stored(), sql)).toEqual([]);

    sql.cells.push(cell("old", "y", 3)); // old enough to be in the copy
    sql.history[1] = { id: 2, ...cell("note", "Lekarz", 5) }; // not grown from what was copied
    expect(compare(stored(), sql)).toEqual([
      { table: "cells", row: '["log","2027-01-04","old"]', problem: "not in the copy" },
      { table: "history", row: "2", problem: "other" },
    ]);
  });

  it("tells a changed text from a missing row", () => {
    const sql = stored();
    sql.cells[0] = { ...sql.cells[0], value: "Dentysta 9:01" };
    sql.history.pop();
    sql.layouts = [];
    expect(compare(stored(), sql)).toEqual([
      { table: "layouts", row: "1", problem: "not in the SQL file" },
      { table: "cells", row: '["log","2027-01-04","note"]', problem: "text" },
      { table: "history", row: "3", problem: "not in the SQL file" },
    ]);
  });

  it("catches a text that a wrangler SQL file brings back changed", () => {
    // As `wrangler d1 export` writes it: line breaks as \n inside the text, put back by replace(),
    // which also turns a \n the note had in it into a line break.
    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY, seq INTEGER, layout INTEGER);
      CREATE TABLE layouts (user INTEGER, version INTEGER, body TEXT, at INTEGER);
      CREATE TABLE cells (user INTEGER, page TEXT, row TEXT, col TEXT, value TEXT, at INTEGER, seq INTEGER);
      CREATE TABLE history (id INTEGER PRIMARY KEY, user INTEGER, page TEXT, row TEXT, col TEXT, value TEXT, at INTEGER, seq INTEGER);
      INSERT INTO "users" ("id","seq","layout") VALUES(1,2,0);
      INSERT INTO "cells" ("user","page","row","col","value","at","seq") VALUES(1,'notes','r1','path',replace('C:\\notes\\new\\nnext line','\\n',char(10)),10,1);
      INSERT INTO "cells" ("user","page","row","col","value","at","seq") VALUES(1,'notes','r1','text',replace('two\\nlines','\\n',char(10)),20,2);
    `);
    const copy: Stored = {
      seq: 2,
      layout: 0,
      layouts: [],
      cells: [
        {
          page: "notes",
          row: "r1",
          col: "path",
          value: "C:\\notes\\new\nnext line",
          at: 10,
          seq: 1,
        },
        { page: "notes", row: "r1", col: "text", value: "two\nlines", at: 20, seq: 2 },
      ],
      history: [],
    };
    expect(compare(copy, fromSql(db, 1)!)).toEqual([
      { table: "cells", row: '["notes","r1","path"]', problem: "text" },
    ]);
    expect(fromSql(db, 2)).toBeNull();
  });
});

describe("backup folders", () => {
  it("never reuses a folder", () => {
    expect(folderName(["notes.txt"], "2027-03-12")).toBe("2027-03-12");
    expect(folderName(["2027-03-12", "2027-03-12-2"], "2027-03-12")).toBe("2027-03-12-3");
  });

  it("finds the newest copy, also among several of one day", () => {
    const names = ["2027-03-11", "2027-03-12-10", "x", "2027-03-12", "2026-12-31", "2027-03-12-2"];
    expect(newestFirst(names)).toEqual([
      "2027-03-12-10",
      "2027-03-12-2",
      "2027-03-12",
      "2027-03-11",
      "2026-12-31",
    ]);
  });
});

describe("wentDown", () => {
  const summary = (accounts: Partial<Summary["accounts"][number]>[]): Summary => ({
    format: "notatki-backup",
    version: 1,
    at: 0,
    epoch: "e",
    accounts: accounts.map((a) => ({
      id: 1,
      email: "a@example.com",
      file: "",
      sha256: "",
      seq: 10,
      layout: 1,
      cells: 5,
      history: 8,
      layouts: 1,
      ...a,
    })),
    sql: { file: "database.sql", sha256: "" },
    warnings: [],
    problems: [],
  });

  it("accepts growth and reports anything that went down", () => {
    expect(wentDown(summary([{}]), summary([{ seq: 12, history: 9 }, { id: 2 }]))).toEqual([]);
    expect(wentDown(summary([{}, { id: 2 }]), summary([{ seq: 9, history: 7 }]))).toEqual([
      "account 1: the last change number went down from 10 to 9",
      "account 1: the versions went down from 8 to 7",
      "account 2 (a@example.com) is no longer in the database",
    ]);
  });

  it("looks only at the accounts a copy was made of", () => {
    const before = summary([{}, { id: 2, email: "b@example.com" }]);
    const some = { ...summary([{ seq: 9 }]), only: ["a@example.com"] };
    expect(wentDown(before, some)).toEqual([
      "account 1: the last change number went down from 10 to 9",
    ]);
    const gone = { ...summary([]), only: ["a@example.com"] };
    expect(wentDown(before, gone)).toEqual([
      "account 1 (a@example.com) is no longer in the database",
    ]);
  });

  it("leaves out an account that could not be copied this time", () => {
    const before = summary([{}, { id: 2, email: "b@example.com" }]);
    expect(wentDown(before, summary([{ id: 2, email: "b@example.com" }]), new Set([1]))).toEqual(
      [],
    );
  });
});

describe("inSteps", () => {
  const rows = Array.from({ length: 12_001 }, (_, n) => ({ n }));

  it("reads in steps, and halves a step the database can't answer at once", () => {
    const steps: number[] = [];
    const read = (step: number, last: { n: number } | undefined) => {
      steps.push(step);
      // As D1 does with a result over 50 MB.
      if (step > 3000) throw new Error("D1_ERROR: the result is too big");
      const from = last ? last.n + 1 : 0;
      return rows.slice(from, from + step);
    };
    expect(inSteps(read)).toEqual(rows);
    expect(steps).toEqual([5000, 2500, 2500, 2500, 2500, 2500]);
  });

  it("gives up when not even one row can be read", () => {
    let tries = 0;
    const read = () => {
      tries++;
      throw new Error("no connection");
    };
    expect(() => inSteps(read)).toThrow("no connection");
    expect(tries).toBe(14);
  });
});
