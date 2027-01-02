import type { Lang } from "../core/dates.ts";
import { NAMES, type Names } from "./names.ts";

export interface ReadmeFacts {
  /** The account's language: its text comes first, and the files are named in it. */
  lang: Lang;
  date: Date;
  email: string;
  tabs: number;
  notes: number;
  versions: number;
  unsent: number;
  historyComplete: boolean;
  /** "none" when there is no layout or it has no tabs, "broken" when it could not be read. */
  layout: "ok" | "none" | "broken";
  tables: { file: string; title: string }[];
  /** A notebook of projects: its tables are journals and sections of entries. */
  projects: boolean;
  hidden: number;
  /** Some text was longer than an Excel cell holds. */
  shortened: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");

const list = (rows: [string, string][], indent: string) => {
  const width = Math.max(...rows.map(([name]) => name.length)) + 2;
  return rows.map(([name, text]) => indent + name.padEnd(width) + text);
};

function polish(f: ReadmeFacts, n: Names): string[] {
  const d = f.date;
  const when = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, godz. ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const tables = f.layout === "ok";
  return [
    "BRAIN DUMP – KOPIA WSZYSTKICH NOTATEK",
    "",
    "To jest pełna kopia notatek z aplikacji Brain Dump. Żeby ją przeczytać, nie",
    "trzeba ani tej aplikacji, ani internetu, ani hasła.",
    "",
    ...list(
      [
        ["Kopia z dnia:", `${when} (czas tego komputera)`],
        ["Konto:", f.email],
        ["Zakładki:", String(f.tabs)],
        ["Notatki:", `${f.notes} (wypełnione komórki)`],
        ["Wersje w historii:", String(f.versions)],
        ["Niewysłane zmiany:", `${f.unsent} (z tego urządzenia, są w tej kopii)`],
      ],
      "",
    ),
    "",
    f.historyComplete
      ? "Historia jest pełna: to wszystkie wersje notatek zapisane na serwerze."
      : "Historia nie jest pełna: są w niej tylko zmiany wpisane na tym urządzeniu.",
    ...(f.layout === "none"
      ? [
          "",
          "Nie ma zapisanego układu zakładek albo nie ma w nim zakładek, więc nie ma",
          `też tabel. Wszystkie notatki są w pliku ${n.folder}/${n.hidden}.csv i w jedynym`,
          `arkuszu pliku ${n.workbook}.`,
        ]
      : f.layout === "broken"
        ? [
            "",
            "Zapisanego układu zakładek nie udało się odczytać, więc nie ma tabel.",
            `Wszystkie notatki są w pliku ${n.folder}/${n.hidden}.csv i w jedynym arkuszu pliku`,
            `${n.workbook}, a układ, taki jak był, w pliku notes.json.`,
          ]
        : []),
    "",
    "",
    "JAK OTWORZYĆ",
    "",
    "Najpierw rozpakuj ten plik ZIP. W Windows kliknij go prawym przyciskiem myszy",
    "i wybierz „Wyodrębnij wszystkie”. Plik ZIP nie jest skompresowany ani",
    "zabezpieczony hasłem, więc otworzy go każdy program do archiwów.",
    "",
    `Excel: otwórz plik ${n.workbook}. Każda tabela to osobny arkusz (nazwy arkuszy`,
    "są na dole okna).",
    "",
    `Notion: wybierz Import, a potem CSV, i wskaż jeden plik z folderu ${n.folder}.`,
    "Każdy plik to jedna tabela. Powtórz to dla każdego pliku.",
    "",
    "",
    "CO JEST W ŚRODKU",
    "",
    n.readme,
    "    Ten opis.",
    "",
    n.workbook,
    ...(tables
      ? [
          "    Tabele wszystkich zakładek, tak jak w aplikacji: jeden arkusz na tabelę.",
          "    Pierwszy wiersz to nazwy kolumn.",
        ]
      : [`    Jeden arkusz ze wszystkimi notatkami, tak jak w ${n.folder}/${n.hidden}.csv.`]),
    ...(tables
      ? [
          "",
          n.folder,
          "    Te same tabele jako pliki CSV, jeden plik na tabelę:",
          ...list(
            f.tables.map((t) => [`${n.folder}/${t.file}.csv`, t.title]),
            "      ",
          ),
          ...(f.projects
            ? [
                "    Kolumny mają te same nazwy co w aplikacji, z jednostką w nawiasie.",
                "    Dziennik projektu ma wiersz na dzień, a każda inna jego część wiersz",
                "    na wpis, od najstarszego: dzień, w którym go zaczęto, tytuł i treść.",
                "    Gdy w polu z liczbą są też słowa (5K wolno), obok liczby jest kolumna",
                "    z tym, co wpisano. Pierwsza zakładka ma wiersz na zadanie, od",
                "    najstarszego: jego treść i dni, w których je dodano, przeniesiono do",
                "    „Teraz” i zrobiono. Część z cytatami ma wiersz na cytat: dzień, w którym",
                "    go zapisano, i sam cytat.",
              ]
            : [
                "    Kolumny mają te same nazwy co w aplikacji; przed nimi bywa jeszcze dzień,",
                "    miesiąc albo rok. W tabeli z pozycjami (na przykład zajęć) wiersz to",
                "    jedna pozycja w jednym roku, z miesiącami I–XII i sumą za rok, a plik",
                `    z „-${n.days}” w nazwie ma jej wpisy z poszczególnych dni. W liście na każdy`,
                "    miesiąc najpierw jest wiersz z polami miesiąca, potem wiersze listy.",
              ]),
        ]
      : []),
    "",
    `${n.folder}/${n.hidden}.csv`,
    ...(tables
      ? [
          "    Notatki, których obecny układ zakładek nie pokazuje, na przykład",
          `    z usuniętej kolumny albo zakładki. Jest ich: ${f.hidden}. Nic nie zginęło.`,
        ]
      : [`    Wszystkie notatki, jedna komórka w wierszu. Jest ich: ${f.hidden}.`]),
    "",
    n.history,
    "    Każda zapamiętana wersja każdej komórki, od najstarszej.",
    "",
    "notes.json",
    "    Wszystko w jednym pliku, bez żadnych zmian: notatki, historia, zmiany",
    "    z tego urządzenia i układ zakładek. Z niego da się odtworzyć całość.",
    "",
    "",
    "LICZBY, DATY I TEKST",
    "",
    "To, co aplikacja liczy jako liczbę (na przykład 4,5 albo 700+1500), jest",
    "w tabelach liczbą (4,5 i 2500), więc Excel może to sumować. Kolumny wyliczane",
    "mają wartości takie jak w aplikacji. Wszystko inne jest tekstem dokładnie",
    "takim, jak go wpisano. W plikach CSV liczby mają kropkę (4.5), a daty zapis",
    "RRRR-MM-DD (2027-01-04). Dokładny zapis każdej komórki jest w notes.json.",
    "Tekst, który zaczyna się od = + - albo @, ma w plikach CSV z przodu apostrof,",
    "żeby Excel nie uruchomił go jak formuły.",
    ...(f.shortened
      ? [
          "Excel mieści w komórce najwyżej 32 767 znaków, więc dłuższe notatki są",
          `w ${n.workbook} skrócone i kończą się znakiem […]. W całości są w plikach`,
          "CSV i w notes.json.",
        ]
      : []),
    "",
    "",
    `KOLUMNY PLIKÓW ${n.hidden}.csv I ${n.history}`,
    "",
    ...list(
      [
        ["page", "zakładka: jej identyfikator, na przykład log"],
        ["row", "wiersz: dzień (2027-01-04), miesiąc (2027-01) albo identyfikator"],
        ["", "pozycji lub wiersza listy (w liście na każdy miesiąc: 2027-01/…)"],
        ["col", "kolumna: jej identyfikator, a w tabeli z pozycjami dzień"],
        ["", "(2027-01-04) albo miesiąc i kolumna (2027-01:in); name, group,"],
        ["", "order, show i hidden to nazwa pozycji, jej grupa, kolejność,"],
        ["", "sposób podsumowania i ukrycie"],
        ["value", "wartość dokładnie taka, jak ją wpisano; pusta: komórkę wyczyszczono"],
        ["changed", "kiedy ją wpisano: data i godzina UTC (2027-01-04T08:30:00.000Z)"],
      ],
      "",
    ),
    "",
    `Wyczyszczonych komórek nie ma w ${n.hidden}.csv; są w notes.json.`,
    "",
    "",
    "POLA PLIKU notes.json",
    "",
    ...list(
      [
        ["format, version", "„notatki-export” i 1: rodzaj i wersja tego pliku"],
        ["exportedAt", "kiedy zrobiono kopię"],
        ["account", "konto: id, email, name"],
        ["historyComplete", "true: historia jest pełna; false: tylko z tego urządzenia"],
        ["layoutVersion", "numer obecnego układu zakładek"],
        ["layout", "obecny układ: zakładki, kolumny, wzory (null: brak)"],
        ["layouts", "znane wersje układu: version, at, layout"],
        ["cells", "obecna wartość każdej komórki: page, row, col, value, at"],
        ["history", "znane wersje komórek: page, row, col, value, at"],
        ["log", "zmiany wpisane na tym urządzeniu; sent: false – serwer"],
        ["", "jej nie ma"],
      ],
      "",
    ),
    "",
    "Czasy (exportedAt i at) to liczba milisekund od 1 stycznia 1970 r., 00:00 UTC.",
  ];
}

function english(f: ReadmeFacts, n: Names): string[] {
  const hidden = f.hidden === 1 ? "There is 1." : `There are ${f.hidden}.`;
  const d = f.date;
  const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const tables = f.layout === "ok";
  return [
    "BRAIN DUMP – A COPY OF ALL NOTES",
    "",
    "This is a complete copy of the notes in the Brain Dump app. Reading it",
    "needs neither the app, nor the internet, nor a password.",
    "",
    ...list(
      [
        ["Made:", `${when} (this computer's time)`],
        ["Account:", f.email],
        ["Tabs:", String(f.tabs)],
        ["Notes:", `${f.notes} (cells with something in them)`],
        ["Versions in history:", String(f.versions)],
        ["Unsent changes:", `${f.unsent} (from this device, they are in this copy)`],
      ],
      "",
    ),
    "",
    f.historyComplete
      ? "The history is complete: it holds every version saved on the server."
      : "The history is not complete: it holds only the changes typed on this device.",
    ...(f.layout === "none"
      ? [
          "",
          "No layout of tabs was saved, or it has no tabs, so there are no tables. All",
          `notes are in ${n.folder}/${n.hidden}.csv and in the only sheet of ${n.workbook}.`,
        ]
      : f.layout === "broken"
        ? [
            "",
            "The saved layout of tabs could not be read, so there are no tables. All",
            `notes are in ${n.folder}/${n.hidden}.csv and in the only sheet of ${n.workbook}, and`,
            "the layout, as it was, in notes.json.",
          ]
        : []),
    "",
    "",
    "HOW TO OPEN IT",
    "",
    "First unpack this ZIP file. On Windows, right-click it and choose",
    '"Extract All". The ZIP file is not compressed and has no password, so any',
    "archive program opens it.",
    "",
    `Excel: open ${n.workbook}. Each table is a sheet (their names are at the`,
    "bottom of the window).",
    "",
    `Notion: choose Import, then CSV, and pick one file from the ${n.folder} folder.`,
    "Each file is one table. Repeat this for every file.",
    "",
    "",
    "WHAT IS INSIDE",
    "",
    n.readme,
    "    This text.",
    "",
    n.workbook,
    ...(tables
      ? [
          "    The tables of all tabs, as in the app: one sheet per table. The first",
          "    row holds the column names.",
        ]
      : [`    One sheet with all notes, as in ${n.folder}/${n.hidden}.csv.`]),
    ...(tables
      ? [
          "",
          n.folder,
          "    The same tables as CSV files, one file per table:",
          ...list(
            f.tables.map((t) => [`${n.folder}/${t.file}.csv`, t.title]),
            "      ",
          ),
          ...(f.projects
            ? [
                "    The columns have the names they have in the app, with the unit in",
                "    brackets. A project's journal has a row a day, and each of its other",
                "    sections a row an entry, oldest first: the day it was begun, its title",
                "    and its text. Where a number box also holds words (5K slow pace), a",
                "    column next to the number has what was typed. The first tab has a row",
                "    a task, oldest first: its text and the days it was added, lifted into",
                "    Now and done. A section of quotes has a row a quote: the day it was",
                "    written and the quote.",
              ]
            : [
                "    The columns have the names they have in the app, some after a day, month",
                "    or year. In a table of items (activities, say) a row is one item in",
                "    one year, with the months I-XII and the year's total; the file with",
                `    "-${n.days}" in its name has its entries of single days. A list kept per`,
                "    month has a row with the month's fields first, then the list's rows.",
              ]),
        ]
      : []),
    "",
    `${n.folder}/${n.hidden}.csv`,
    ...(tables
      ? [
          "    Notes that the current layout of tabs does not show, from a removed",
          `    column or tab, say. ${hidden} Nothing was lost.`,
        ]
      : [`    All notes, one cell per row. ${hidden}`]),
    "",
    n.history,
    "    Every known version of every cell, oldest first.",
    "",
    "notes.json",
    "    Everything in one file, unchanged: notes, history, changes made on this",
    "    device and the layout of tabs. Everything can be rebuilt from it.",
    "",
    "",
    "NUMBERS, DATES AND TEXT",
    "",
    "What the app counts as a number (such as 4,5 or 700+1500) is a number in the",
    "tables (4.5 and 2500), so Excel can add it up. Computed columns have the",
    "values the app shows. Everything else is text exactly as it was typed. In",
    "the CSV files numbers have a decimal point (4.5) and dates are written",
    "YYYY-MM-DD (2027-01-04). What was typed in each cell is in notes.json.",
    "In the CSV files, text that starts with = + - or @ has an apostrophe in",
    "front, so that Excel does not run it as a formula.",
    ...(f.shortened
      ? [
          "An Excel cell holds at most 32,767 characters, so longer notes are cut",
          `short in ${n.workbook} and end with […]. They are whole in the CSV files`,
          "and in notes.json.",
        ]
      : []),
    "",
    "",
    `COLUMNS OF ${n.hidden}.csv AND ${n.history}`,
    "",
    ...list(
      [
        ["page", "the tab: its id, such as log"],
        ["row", "the row: a day (2027-01-04), a month (2027-01), or the id of an"],
        ["", "item or list row (in a list kept per month: 2027-01/...)"],
        ["col", "the column: its id; in a table of items also a day (2027-01-04)"],
        ["", "or a month and column (2027-01:in); name, group, order, show and"],
        ["", "hidden are an item's name, group, position, kind of summary and"],
        ["", "whether it is hidden"],
        ["value", "the value exactly as typed; empty: the cell was cleared"],
        ["changed", "when it was typed: date and time in UTC (2027-01-04T08:30:00.000Z)"],
      ],
      "",
    ),
    "",
    `Cleared cells are not in ${n.hidden}.csv; they are in notes.json.`,
    "",
    "",
    "FIELDS OF notes.json",
    "",
    ...list(
      [
        ["format, version", '"notatki-export" and 1: the kind and version of this file'],
        ["exportedAt", "when this copy was made"],
        ["account", "the account: id, email, name"],
        ["historyComplete", "true: the history is complete; false: this device only"],
        ["layoutVersion", "the number of the current layout of tabs"],
        ["layout", "the current layout: tabs, columns, formulas (null: none)"],
        ["layouts", "known versions of the layout: version, at, layout"],
        ["cells", "the current value of every cell: page, row, col, value, at"],
        ["history", "known versions of cells: page, row, col, value, at"],
        ["log", "changes typed on this device; sent: false means the server"],
        ["", "does not have it"],
      ],
      "",
    ),
    "",
    "Times (exportedAt and at) are milliseconds since 1 January 1970, 00:00 UTC.",
  ];
}

/** The readme of a copy: what it holds and how to open it, in the account's language first. */
export function readme(facts: ReadmeFacts): string {
  const names = NAMES[facts.lang];
  const [first, second] =
    facts.lang === "pl"
      ? [polish(facts, names), english(facts, names)]
      : [english(facts, names), polish(facts, names)];
  const rule = "-".repeat(78);
  return "\uFEFF" + [...first, "", rule, "", ...second, ""].join("\r\n");
}
