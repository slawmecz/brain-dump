import { readFileSync } from "node:fs";
import type { Layout } from "../src/core/layout";

/** A made-up notebook with every kind of page, for trying the app and for the browser tests. */
export const demoLayout: Layout = {
  v: 1,
  lang: "pl",
  fontSize: 20,
  pages: [
    {
      id: "log",
      kind: "days",
      title: "Praca",
      fields: [
        { id: "start", label: "Start", type: "time" },
        {
          id: "hours",
          label: "Godz.",
          type: "number",
          top: [{ fn: "avg", per: "days", round: 0.5, unit: "h" }],
          bottom: [{ fn: "sum", vs: "plan" }],
        },
        { id: "total", label: "Narast.", formula: "hours", running: true },
        { id: "plan", label: "Plan", formula: "5 * day" },
      ],
    },
    {
      id: "weight",
      kind: "months",
      title: "Waga",
      fields: [
        { id: "anna", label: "Anna", type: "number" },
        { id: "piotr", label: "Piotr", type: "number" },
      ],
    },
    {
      id: "sport",
      kind: "items",
      title: "Sport",
      groups: [
        { id: "cardio", label: "Wytrzymałość" },
        { id: "gym", label: "Siłownia" },
      ],
      stats: [
        { label: "Dni aktywne", fn: "days", at: "top" },
        { label: "Treningi", fn: "entries" },
      ],
    },
    {
      id: "events",
      kind: "items",
      title: "Wydarzenia",
      groups: [
        { id: "culture", label: "Kultura" },
        { id: "family", label: "Rodzina" },
        { id: "friends", label: "Znajomi" },
        { id: "health", label: "Zdrowie" },
        { id: "home", label: "Dom" },
        { id: "trips", label: "Wyjazdy" },
        { id: "study", label: "Nauka" },
      ],
      stats: [{ label: "Razem", fn: "entries" }],
    },
    {
      id: "budget",
      kind: "ledger",
      title: "Budżet",
      fields: [
        { id: "in", label: "Wpł.", type: "number", width: 5 },
        { id: "out", label: "Wyd.", type: "number", width: 5 },
      ],
      totals: [
        { id: "balance", label: "Bilans", formula: "in - out" },
        { id: "sofar", label: "Narastająco", formula: "in - out", running: true },
      ],
      chart: "balance",
    },
    {
      id: "recipes",
      kind: "list",
      title: "Przepisy",
      groupBy: "cat",
      fields: [
        { id: "cat", label: "Kategoria", width: 12 },
        { id: "name", label: "Nazwa", width: 18 },
        { id: "text", label: "Przepis", width: 40 },
      ],
    },
    {
      id: "bills",
      kind: "list",
      title: "Rachunki",
      monthly: true,
      fields: [
        { id: "date", label: "Data", type: "date" },
        { id: "what", label: "Opis", width: 20 },
        { id: "amount", label: "Kwota", type: "number", width: 7, bottom: [{ fn: "sum" }] },
      ],
      monthFields: [
        { id: "p", label: "Przychody (P)", type: "number" },
        { id: "k", label: "Koszty (K)", type: "number" },
        { id: "d", label: "Dochód (D)", formula: "p - k" },
      ],
    },
  ],
};

/** The biggest page: as many items as a well-used yearly table, about 1400 cells on screen. */
const events: [group: string, name: string][] = [
  ["culture", "Kino"],
  ["culture", "Teatr"],
  ["culture", "Koncert"],
  ["culture", "Wystawa"],
  ["family", "Urodziny"],
  ["family", "Imieniny"],
  ["family", "Obiad u rodziny"],
  ["friends", "Spotkanie"],
  ["friends", "Kawa"],
  ["friends", "Gra w karty"],
  ["health", "Lekarz"],
  ["health", "Dentysta"],
  ["health", "Badania"],
  ["home", "Sprzątanie"],
  ["home", "Ogród"],
  ["home", "Naprawy"],
  ["home", "Duże zakupy"],
  ["trips", "Wycieczka"],
  ["trips", "Rower"],
  ["trips", "Góry"],
  ["study", "Kurs angielskiego"],
  ["study", "Książka"],
  ["study", "Wykład"],
];

/** A few entries for the demo notebook: [page, row, column, value]. */
export function demoCells(year: number, month: number): [string, string, string, string][] {
  const m = String(month).padStart(2, "0");
  const day = (d: number) => `${year}-${m}-${String(d).padStart(2, "0")}`;
  const eventCells = events.flatMap(([group, name], i): [string, string, string, string][] => {
    const id = `00000001${String(i).padStart(2, "0")}`;
    return [
      ["events", id, "name", name],
      ["events", id, "group", group],
      ["events", id, day(((i * 5) % 28) + 1), "×"],
      ["events", id, day(((i * 11 + 3) % 28) + 1), "×"],
    ];
  });
  return [
    ["log", day(1), "start", "8:00"],
    ["log", day(1), "hours", "4,5"],
    ["log", day(2), "start", "13:30"],
    ["log", day(2), "hours", "5"],
    // Not tidied to 8:30: typed on a phone that was closed before the cell was left.
    ["log", day(4), "start", "830"],
    ["weight", `${year}-01`, "anna", "61,5"],
    ["weight", `${year}-01`, "piotr", "82"],
    ["sport", "0000000011", "name", "Bieganie (km)"],
    ["sport", "0000000011", "group", "cardio"],
    ["sport", "0000000011", day(1), "5"],
    ["sport", "0000000011", day(3), "7,5"],
    ["sport", "0000000012", "name", "Basen"],
    ["sport", "0000000012", "group", "cardio"],
    ["sport", "0000000012", day(2), "×"],
    ["sport", "0000000013", "name", "Nogi"],
    ["sport", "0000000013", "group", "gym"],
    ["sport", "0000000013", day(3), "×"],
    ["budget", "0000000021", "name", "Pensja"],
    ["budget", "0000000021", `${year}-01:in`, "5200"],
    ["budget", "0000000021", `${year}-02:in`, "5200"],
    ["budget", "0000000022", "name", "Zakupy"],
    ["budget", "0000000022", `${year}-01:out`, "2100"],
    ["budget", "0000000022", `${year}-02:out`, "2300"],
    ["recipes", "0000000001", "cat", "Zupy"],
    ["recipes", "0000000001", "name", "Pomidorowa"],
    ["recipes", "0000000001", "text", "Bulion, passata, śmietana. Gotować 20 minut."],
    ["recipes", "0000000002", "cat", "Ciasta"],
    ["recipes", "0000000002", "name", "Szarlotka"],
    ["recipes", "0000000002", "text", "Kruche ciasto, jabłka, cynamon."],
    ["bills", `${year}-${m}`, "p", "5800"],
    ["bills", `${year}-${m}`, "k", "1250"],
    ["bills", `${year}-${m}/0000000001`, "date", `${day(2)}`],
    ["bills", `${year}-${m}/0000000001`, "what", "Prąd"],
    ["bills", `${year}-${m}/0000000001`, "amount", "180"],
    ...eventCells,
  ];
}

export interface Notebook {
  layout: Layout;
  cells: [string, string, string, string][];
}

/**
 * The notebook the demo opens. DEMO_NOTEBOOK may name a JSON file ({ layout, cells }) to open
 * instead, to see how other tables look and run the screen tests on them.
 */
export function demoNotebook(now = new Date()): Notebook {
  const file = process.env.DEMO_NOTEBOOK;
  if (file) return JSON.parse(readFileSync(file, "utf8")) as Notebook;
  return { layout: demoLayout, cells: demoCells(now.getFullYear(), now.getMonth() + 1) };
}
