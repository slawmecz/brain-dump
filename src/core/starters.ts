import type { Lang } from "./dates.ts";
import type { Layout, PageOf, Template } from "./layout.ts";

/** A row a yearly or money table starts with: an item to tick or fill in. */
export interface StarterRow {
  id: string;
  name: string;
  group?: string;
  show?: string;
}

/** Starter rows by the id of their tab. */
export type StarterRows = Record<string, StarterRow[]>;

const SHOW = ["auto", "count", "sum", "last", "progress"];

/** Starter rows must belong to the yearly tables of the layout and name their groups. */
export function checkStarter(layout: Layout | null, rows: StarterRows): string[] {
  const errors: string[] = [];
  for (const [id, items] of Object.entries(rows)) {
    const page = layout?.pages.find((p) => p.id === id);
    if (page?.kind !== "items" && page?.kind !== "ledger") {
      errors.push(`"${id}" is not a yearly table of this layout`);
      continue;
    }
    const groups = (page.groups ?? []).map((g) => g.id);
    for (const item of items) {
      const at = `${id}/${item.id}`;
      if (!/^[a-z0-9_]{1,40}$/.test(item.id ?? "")) errors.push(`${at}: needs a short id`);
      if (!item.name?.trim()) errors.push(`${at}: needs a name`);
      if (groups.length ? !groups.includes(item.group ?? "") : item.group) {
        errors.push(`${at}: unknown group "${item.group ?? ""}"`);
      }
      if (item.show && !SHOW.includes(item.show)) errors.push(`${at}: unknown show "${item.show}"`);
    }
  }
  return errors;
}

/** The cells of starter rows: a name, a group, how months are summed up, and their order. */
export function starterCells(rows: StarterRows): [string, string, string, string][] {
  const cells: [string, string, string, string][] = [];
  for (const [page, items] of Object.entries(rows)) {
    items.forEach((item, i) => {
      cells.push([page, item.id, "name", item.name]);
      if (item.group) cells.push([page, item.id, "group", item.group]);
      if (item.show) cells.push([page, item.id, "show", item.show]);
      cells.push([page, item.id, "order", String(i + 1)]);
    });
  }
  return cells;
}

const inLang = (lang: Lang) => (polish: string, english: string) =>
  lang === "pl" ? polish : english;

/** The paper calendar: twelve plain tables, black on white, of all five kinds. */
export function paperLayout(lang: Lang): Layout {
  const t = inLang(lang);
  const category = { id: "cat", label: t("Kategoria", "Category"), width: 12 };
  const remarks = { id: "remarks", label: t("Uwagi", "Remarks"), width: 20 };
  return {
    v: 1,
    lang,
    fontSize: 20,
    pages: [
      {
        id: "work",
        kind: "days",
        title: t("Praca", "Work"),
        fields: [
          { id: "start", label: "Start", type: "time" },
          { id: "hours", label: t("Godziny", "Hours"), type: "number", bottom: [{ fn: "sum" }] },
          { id: "sofar", label: t("Narastająco", "So far"), formula: "hours", running: true },
        ],
      },
      {
        id: "sleep",
        kind: "days",
        title: t("Sen", "Sleep"),
        fields: [
          { id: "wake", label: t("Pobudka", "Wake-up"), type: "time" },
          { id: "bed", label: t("Do łóżka", "To bed"), type: "time" },
          { id: "asleep", label: t("Zaśnięcie", "Asleep"), type: "time" },
          { id: "nap", label: t("Drzemka", "Nap"), type: "mark", bottom: [{ fn: "count" }] },
        ],
      },
      {
        id: "events",
        kind: "items",
        title: t("Wydarzenia", "Events"),
        groups: [
          { id: "culture", label: t("Kultura i czas wolny", "Culture and free time") },
          { id: "people", label: t("Rodzina i znajomi", "Family and friends") },
          { id: "health", label: t("Zdrowie", "Health") },
          { id: "trips", label: t("Wyjazdy", "Trips") },
        ],
        stats: [{ label: t("Wszystkie wpisy", "All entries"), fn: "entries" }],
      },
      {
        id: "sport",
        kind: "items",
        title: "Sport",
        stats: [
          { label: t("Dni aktywne", "Active days"), fn: "days", at: "top" },
          { label: t("Aktywności", "Activities"), fn: "entries" },
        ],
      },
      {
        id: "hobby",
        kind: "items",
        title: "Hobby",
        groups: [
          { id: "practice", label: t("Ćwiczenia", "Practice") },
          { id: "meets", label: t("Zawody i spotkania", "Events") },
        ],
        stats: [
          { label: t("Dni z hobby", "Days with the hobby"), fn: "days" },
          { label: t("Godziny", "Hours"), fn: "sum" },
        ],
      },
      {
        id: "weight",
        kind: "months",
        title: t("Waga", "Weight"),
        fields: [
          { id: "one", label: t("Osoba 1", "Person 1"), type: "number" },
          { id: "two", label: t("Osoba 2", "Person 2"), type: "number" },
        ],
      },
      {
        id: "budget",
        kind: "ledger",
        title: t("Budżet", "Budget"),
        fields: [
          { id: "in", label: t("Wpływy", "In"), type: "number" },
          { id: "out", label: t("Wydatki", "Out"), type: "number" },
        ],
        totals: [
          { id: "balance", label: t("Bilans", "Balance"), formula: "in - out" },
          {
            id: "sofar",
            label: t("Bilans narastająco", "Balance so far"),
            formula: "in - out",
            running: true,
          },
        ],
        chart: "balance",
      },
      {
        id: "bills",
        kind: "list",
        title: t("Rachunki", "Bills"),
        monthly: true,
        fields: [
          { id: "no", label: t("Lp.", "No."), formula: "nr" },
          { id: "item", label: t("Pozycja", "Item"), width: 20 },
          { id: "home", label: t("Dom (zł)", "Home"), type: "number", bottom: [{ fn: "sum" }] },
          { id: "other", label: t("Inne (zł)", "Other"), type: "number", bottom: [{ fn: "sum" }] },
          remarks,
        ],
        monthFields: [
          { id: "income", label: t("Przychody", "Income"), type: "number" },
          { id: "spent", label: t("Wydatki", "Spending"), type: "number" },
          { id: "left", label: t("Zostaje", "Left over"), formula: "income - spent" },
        ],
      },
      {
        id: "recipes",
        kind: "list",
        title: t("Przepisy", "Recipes"),
        groupBy: "cat",
        fields: [
          category,
          { id: "recipe", label: t("Przepis", "Recipe"), width: 18 },
          { id: "ingredients", label: t("Składniki", "Ingredients"), width: 30 },
          { id: "time", label: t("Czas, temp.", "Time, temp."), width: 11 },
          { id: "method", label: t("Przygotowanie", "Method"), width: 40 },
          remarks,
        ],
      },
      {
        id: "products",
        kind: "list",
        title: t("Produkty", "Products"),
        groupBy: "cat",
        fields: [
          category,
          { id: "product", label: t("Produkt", "Product"), width: 20 },
          { id: "yes", label: t("Tak / nie", "Yes / no"), width: 9 },
          { id: "about", label: t("Opis", "Description"), width: 40 },
        ],
      },
      {
        id: "car",
        kind: "list",
        title: t("Auto", "Car"),
        groupBy: "cat",
        fields: [
          category,
          { id: "item", label: t("Pozycja", "Item"), width: 20 },
          { id: "litres", label: t("Litry", "Litres"), type: "number" },
          { id: "km", label: "Km", type: "number", width: 6 },
          { id: "per100", label: "l/100 km", formula: "100 * litres / km" },
          { id: "price", label: t("Cena (zł)", "Price"), type: "number" },
          { id: "due", label: t("Termin", "Due"), width: 10 },
          remarks,
        ],
      },
      {
        id: "notes",
        kind: "list",
        title: t("Notatki", "Notes"),
        groupBy: "cat",
        fields: [
          category,
          { id: "heading", label: t("Hasło", "Heading"), width: 18 },
          { id: "text", label: t("Treść", "Text"), width: 40 },
          remarks,
        ],
      },
    ],
  };
}

/** The items the paper calendar's yearly and money tables start with. */
export function paperRows(lang: Lang): StarterRows {
  const t = inLang(lang);
  return {
    events: [
      { id: "cinema", name: t("Kino", "Cinema"), group: "culture" },
      { id: "theatre", name: t("Teatr", "Theatre"), group: "culture" },
      { id: "meeting", name: t("Spotkanie", "Get-together"), group: "people" },
      { id: "doctor", name: t("Lekarz", "Doctor"), group: "health" },
      { id: "trip", name: t("Wycieczka", "Trip"), group: "trips" },
    ],
    sport: [
      { id: "running", name: t("Bieganie (km)", "Running (km)"), show: "sum" },
      { id: "cycling", name: t("Rower (km)", "Cycling (km)"), show: "sum" },
      { id: "swimming", name: t("Basen", "Swimming") },
      { id: "gym", name: t("Siłownia", "Gym") },
    ],
    budget: [
      { id: "salary", name: t("Pensja", "Salary") },
      { id: "shopping", name: t("Zakupy", "Shopping") },
    ],
  };
}

const STARTER = new Set(
  (["pl", "en"] as const).flatMap((lang) =>
    starterCells(paperRows(lang)).map((cell) => JSON.stringify(cell)),
  ),
);

/** Whether a cell is one of the rows a new paper calendar starts with, in either language. */
export const isStarterCell = (page: string, row: string, col: string, value: string) =>
  STARTER.has(JSON.stringify([page, row, col, value]));

/** The templates every notebook of projects can make a project from. */
export function builtInTemplates(lang: Lang): Template[] {
  const t = inLang(lang);
  const hours = {
    id: "hours",
    label: t("Godziny", "Hours"),
    type: "number",
    unit: "h",
    total: "sum",
  } as const;
  const note = { id: "text", label: t("Notatka", "Note"), type: "text" } as const;
  return [
    {
      id: "research",
      title: t("Badania", "Research"),
      sections: [
        { title: t("Dziennik", "Journal"), kind: "journal", fields: [hours, note] },
        {
          title: t("Wyniki", "Findings"),
          kind: "notes",
          hint: t(
            "Wynik: tytuł, potem co i dlaczego, z linkiem do przebiegu",
            "A finding: a title, then what and why, with a link to the run",
          ),
        },
        {
          title: t("Literatura", "Literature"),
          kind: "notes",
          hint: t(
            "Jeden wpis na artykuł: tytuł, link, rok i trzy zdania o tym, co robi",
            "One entry per paper: its title, the link, the year, three lines on what it does",
          ),
        },
        {
          title: t("Zrozumienie", "Understanding"),
          kind: "notes",
          hint: t(
            "Pytanie, potem odpowiedź własnymi słowami",
            "A question, then the answer in your own words",
          ),
        },
        {
          title: t("Pomysły", "Ideas"),
          kind: "notes",
          hint: t(
            "Pomysł do sprawdzenia: co i dlaczego może zadziałać",
            "An idea to try: what, and why it might work",
          ),
        },
      ],
    },
    {
      id: "sport",
      title: "Sport",
      sections: [
        {
          title: t("Dziennik", "Log"),
          kind: "journal",
          fields: [
            { id: "training", label: t("Trening", "Training"), type: "text" },
            { id: "run", label: t("Bieg", "Run"), type: "number", unit: "km", total: "sum" },
            { id: "weight", label: t("Waga", "Weight"), type: "number", unit: "kg", total: "avg" },
          ],
        },
        {
          title: t("Rekordy", "Records"),
          kind: "notes",
          hint: t(
            "Rekord albo pomiar, na przykład „Wyciskanie 80 kg” albo „Biceps 38 cm”",
            "A record or a measure, such as “Bench press 80 kg” or “Biceps 38 cm”",
          ),
        },
      ],
    },
    {
      id: "blank",
      title: t("Projekt", "Project"),
      sections: [
        { title: t("Dziennik", "Journal"), kind: "journal", fields: [hours, note] },
        { title: t("Notatki", "Notes"), kind: "notes" },
      ],
    },
  ];
}

/** A title as an id: small letters a to z, digits and "_", starting with a letter. */
export function slug(title: string, fallback: string): string {
  const plain = title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[łŁ]/g, "l")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const id = /^[a-z]/.test(plain) ? plain : plain ? `${fallback}_${plain}` : fallback;
  return id.slice(0, 20).replace(/_+$/, "");
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * An id for something made by hand: its title in short and four random characters, so it
 * never lands on the notes of a hidden part that had the same title.
 */
export function newId(title: string, fallback: string): string {
  const random = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => LETTERS[b % 36]);
  return `${slug(title, fallback)}_${random.join("")}`;
}

/** A project made from a template; its sections take their ids from their titles. */
export function projectFrom(template: Template, id: string): PageOf<"project"> {
  const taken = new Set<string>();
  const sections = template.sections.map((section) => {
    const base = slug(section.title, "section");
    let sectionId = base;
    for (let n = 2; taken.has(sectionId); n++) sectionId = `${base}_${n}`;
    taken.add(sectionId);
    return { id: sectionId, ...section };
  });
  return { id, kind: "project", title: template.title, sections };
}

/** A new notebook of projects: the desk, then one project made from the template. */
export function projectsLayout(template: Template, lang: Lang): Layout {
  const t = inLang(lang);
  return {
    v: 1,
    lang,
    fontSize: 20,
    pages: [
      { id: "desk", kind: "desk", title: t("Biurko", "Desk") },
      projectFrom(template, newId(template.title, "project")),
    ],
  };
}
