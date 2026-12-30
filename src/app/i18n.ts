import type { Lang } from "../core/dates";
import type { Hidden } from "./Assistant";

const pl = {
  appName: "Brain Dump",
  day: "Dzień",
  year: "Rok",
  previous: "Wcześniej",
  next: "Dalej",
  today: "Dziś",
  total: "Razem",
  newItem: "dopisz nową pozycję",
  newRow: "dopisz",
  noGroup: "Bez kategorii",
  offline: "Brak internetu – wszystko zapisuje się na tym komputerze.",
  syncFailed: "Nie udało się wysłać zmian – spróbuję ponownie.",
  notSaved:
    "Ten komputer nie może zapisać notatek – nie zamykaj aplikacji, dopóki nie wyśle ich na serwer.",
  signedOut: "Zaloguj się ponownie, żeby zapisywać na serwerze.",
  refused:
    "Jedna z notatek jest za długa, żeby zapisać ją na serwerze – jest tylko na tym komputerze.",
  update:
    "Jest nowa wersja aplikacji – zamknij ją i otwórz ponownie. Notatki są zapisane na tym komputerze.",
  limit:
    "Serwer przyjął już dziś tyle zmian z tego konta, ile może – resztę wyślę jutro. Notatki są zapisane na tym komputerze.",
  full: "Na serwerze nie ma już miejsca na notatki tego konta – są tylko na tym komputerze. Powiedz o tym osobie, od której masz zaproszenie.",
  signIn: "Zaloguj się",
  signInText: "Zaloguj się kontem Google. Potem aplikacja pamięta Cię na tym urządzeniu.",
  inviteNeeded: "To konto nie ma jeszcze zaproszenia. Poproś o link z zaproszeniem.",
  loginFailed: "Logowanie się nie udało. Spróbuj jeszcze raz.",
  noStorage: "Ta przeglądarka nie pozwala zapisywać notatek.",
  loading: "Wczytuję…",
  privacy: "Prywatność",
  brokenTab:
    "Tej zakładki nie da się pokazać. Notatki są zapisane, a w Historii można przywrócić wcześniejszy układ.",
  close: "Zamknij",
  assistant: "Asystent",
  assistantIntro:
    "Napisz albo powiedz, co zmienić w tabelach, na przykład: „dodaj kolumnę Uwagi w zakładce Sen” albo „większe litery”. Asystent nie widzi Twoich notatek.",
  you: "Ty",
  yourMessage: "Twoja wiadomość",
  send: "Wyślij",
  speak: "Mów",
  listening: "Słucham… (kliknij, gdy skończysz)",
  assistantWorking: "Asystent pracuje…",
  assistantOffline: "Asystent działa tylko z internetem.",
  assistantLimit: "Na dziś to już wszystko – asystent odpowie znowu jutro.",
  assistantBudget:
    "Asystent wykorzystał już limit na ten miesiąc. Znowu zadziała pierwszego dnia następnego miesiąca. Notatki zapisują się jak zwykle.",
  assistantOff: "Asystent nie jest włączony dla tego konta.",
  assistantFailed: "Nie udało się połączyć z asystentem. Spróbuj za chwilę.",
  assistantNoReply: "Asystent nie odpowiedział. Napisz to inaczej i spróbuj jeszcze raz.",
  micBlocked: "Przeglądarka nie pozwala używać mikrofonu.",
  micFailed: "Nie udało się rozpoznać mowy. Spróbuj jeszcze raz albo napisz.",
  history: "Historia",
  historyIntro:
    "Tu są ostatnie zmiany w notatkach i w układzie tabel. Każda wcześniejsza wersja jest zapisana, więc zawsze można do niej wrócić.",
  historyNotes: "Notatki",
  historyLayouts: "Układ tabel",
  before: "Przed zmianą:",
  after: "Po zmianie:",
  empty: "(puste)",
  bringBack: "Przywróć to, co było",
  noteBack: "Przywrócono. Ta zmiana też jest zapisana w historii.",
  bringBackLayout: "Przywróć układ sprzed tej zmiany",
  layoutAsk: "Po przywróceniu:",
  layoutSafe:
    "Żadne notatki nie znikną. Wpisy w ukrytych kolumnach i zakładkach wrócą, gdy przywrócisz nowszy układ.",
  yesBringBack: "Tak, przywróć",
  cancel: "Anuluj",
  layoutBack: "Przywrócono układ. Ta zmiana też jest zapisana w historii.",
  layoutMoved: "Układ zmienił się w międzyczasie. Sprawdź listę jeszcze raz.",
  firstLayout: "Pierwszy układ tabel",
  chooseTitle: "Od czego chcesz zacząć?",
  chooseAgain: "Notatnik jest jeszcze pusty, więc możesz wybrać jeszcze raz.",
  choices: {
    paper: [
      "Kalendarz papierowy",
      "Czarno na białym, jak papierowy kalendarz: duże tabele na dni, miesiące i listy",
    ],
    research: ["Badania", "Projekt: dziennik, wyniki, literatura"],
    sport: ["Sport", "Linijka na dzień: trening, bieg, waga"],
    blank: ["Pusty projekt", "Dziennik i notatki"],
  } as Record<string, [string, string]>,
  language: "Język",
  chooseFailed: "Nie udało się zapisać wyboru. Sprawdź internet i spróbuj jeszcze raz.",
  notLoaded: "Nie udało się wczytać tej strony. Sprawdź internet i odśwież stronę.",
  back: "Wróć",
  startAgainText: "Notatnik jest jeszcze pusty: możesz zacząć od czegoś innego.",
  startAgain: "Zacznij od nowa",
  more: "Więcej",
  newEntry: (section: string) => `Nowy wpis: ${section}`,
  entryHint: "Nowy wpis: tytuł, a pod nim treść",
  entryTitle: "Tytuł",
  entryText: "Treść",
  allEntries: (count: number) => `Wszystkie wpisy (${count})`,
  wholeJournal: "Cały dziennik",
  average: "śr.",
  uncountedHint:
    "Na czerwono: nie dodane do miesiąca. Na początku pola ma być jedna liczba, na przykład „5 km wolno”.",
  newProject: "Nowy projekt",
  projectName: "Nazwa nowego projektu",
  fromTemplate: "Z szablonu:",
  addProjectFailed: "Nie udało się dodać projektu. Sprawdź internet i spróbuj jeszcze raz.",
  unreadable: "Nie da się odczytać tej wersji.",
  noChanges: "Nie ma jeszcze żadnych zmian.",
  showOlder: "Pokaż starsze",
  historyOffline: "Historia działa tylko z internetem. Notatki zapisują się jak zwykle.",
  historyFailed: "Nie udało się wczytać historii. Spróbuj za chwilę.",
  changedLayout: "Zmieniłem układ tabel.",
  hiddenNotes: ({ page, section, column, notes }: Hidden) => {
    const what = column
      ? `Ukryto kolumnę »${column}« w ${section ? `sekcji »${section}«` : `zakładce »${page}«`}`
      : section
        ? `Ukryto sekcję »${section}« w projekcie »${page}«`
        : `Ukryto zakładkę »${page}«`;
    return `${what} (liczba wpisów: ${notes}). Wpisy zostają zapisane i wrócą, gdy cofniesz tę zmianę.`;
  },
  undoChange: "Cofnij tę zmianę",
  undone: "Cofnięto tę zmianę. Obie wersje są zapisane w historii.",
  undoMoved:
    "Nie cofnięto, bo układ zmienił się w międzyczasie. Wcześniejsze wersje są w Historii.",
  copyIntro:
    "Możesz też zapisać na dysku kopię wszystkich notatek z całą historią. Tabele z kopii otwierają się w Excelu, bez tej aplikacji.",
  saveCopy: "Zapisz kopię na dysk",
  savingCopy: "Przygotowuję kopię…",
  copySaved: (name: string) => `Zapisano kopię w pliku ${name}, zwykle w folderze Pobrane.`,
  copyPartial:
    "Nie było połączenia z serwerem, więc jest w niej tylko to, co jest na tym komputerze.",
  copyFailed: "Nie udało się zapisać kopii. Spróbuj jeszcze raz.",
  unsent: (count: number, since: string) => `Niewysłane zmiany: ${count}, najstarsza z ${since}.`,
};

const en: typeof pl = {
  appName: "Brain Dump",
  day: "Day",
  year: "Year",
  previous: "Earlier",
  next: "Later",
  today: "Today",
  total: "Total",
  newItem: "add a new item",
  newRow: "add",
  noGroup: "No category",
  offline: "Offline – everything is saved on this device.",
  syncFailed: "Could not send changes – will try again.",
  notSaved:
    "This device can't save notes – keep the app open until it has sent them to the server.",
  signedOut: "Sign in again to save to the server.",
  refused: "A note is too long to save to the server – it is only on this device.",
  update:
    "A new version of the app is ready – close it and open it again. Your notes are saved here.",
  limit:
    "The server has taken as many changes from this account today as it can – the rest go out tomorrow. Your notes are saved here.",
  full: "This account has no more room on the server – its notes are only on this device. Tell the person who invited you.",
  signIn: "Sign in",
  signInText: "Sign in with Google. The app then remembers you on this device.",
  inviteNeeded: "This account has no invite yet. Ask for an invite link.",
  loginFailed: "Sign-in failed. Please try again.",
  noStorage: "This browser does not allow saving notes.",
  loading: "Loading…",
  privacy: "Privacy",
  brokenTab:
    "This tab can't be shown. Its notes are kept, and History can bring back an earlier layout.",
  close: "Close",
  assistant: "Assistant",
  assistantIntro:
    "Write or say what to change in the tables, for example “add a Remarks column to Sleep” or “bigger letters”. The assistant can't see your notes.",
  you: "You",
  yourMessage: "Your message",
  send: "Send",
  speak: "Speak",
  listening: "Listening… (click when done)",
  assistantWorking: "The assistant is working…",
  assistantOffline: "The assistant needs the internet.",
  assistantLimit: "That's all for today – the assistant will answer again tomorrow.",
  assistantBudget:
    "The assistant has used up this month's budget. It works again on the first day of next month. Notes save as usual.",
  assistantOff: "The assistant is not switched on for this account.",
  assistantFailed: "Could not reach the assistant. Try again in a moment.",
  assistantNoReply: "The assistant gave no answer. Say it differently and try again.",
  micBlocked: "The browser does not allow the microphone.",
  micFailed: "Speech was not recognised. Try again or type.",
  history: "History",
  historyIntro:
    "Here are the latest changes to your notes and to the layout of the tables. Every earlier version is kept, so you can always go back to it.",
  historyNotes: "Notes",
  historyLayouts: "Layout of the tables",
  before: "Before:",
  after: "After:",
  empty: "(empty)",
  bringBack: "Bring back what was there",
  noteBack: "Brought back. This change is kept in the history too.",
  bringBackLayout: "Bring back the layout from before this change",
  layoutAsk: "Bringing it back will do this:",
  layoutSafe:
    "No notes will disappear. Entries in hidden columns and tabs come back when you bring back a newer layout.",
  yesBringBack: "Yes, bring it back",
  cancel: "Cancel",
  layoutBack: "The layout is back. This change is kept in the history too.",
  layoutMoved: "The layout changed in the meantime. Please check the list again.",
  firstLayout: "The first layout of the tables",
  chooseTitle: "What do you want to start with?",
  chooseAgain: "The notebook is still empty, so you can choose again.",
  choices: {
    paper: [
      "Paper calendar",
      "Black on white, like a paper planner: big tables for days, months and lists",
    ],
    research: ["Research", "A project: journal, findings, literature"],
    sport: ["Sport", "A line a day: training, run, weight"],
    blank: ["Blank project", "A journal and notes"],
  },
  language: "Language",
  chooseFailed: "Could not save the choice. Check the internet and try again.",
  notLoaded: "This page could not be loaded. Check the internet and reload the page.",
  back: "Back",
  startAgainText: "The notebook is still empty: you can start with something else.",
  startAgain: "Start again",
  more: "More",
  newEntry: (section: string) => `New entry: ${section}`,
  entryHint: "New entry: a title, then the text below it",
  entryTitle: "Title",
  entryText: "Text",
  allEntries: (count: number) => `All entries (${count})`,
  wholeJournal: "The whole journal",
  average: "avg",
  uncountedHint:
    "In red: not added to the month. Start the box with one number, such as “5K slow pace”.",
  newProject: "New project",
  projectName: "Name of the new project",
  fromTemplate: "From the template:",
  addProjectFailed: "Could not add the project. Check the internet and try again.",
  unreadable: "This version can't be read.",
  noChanges: "No changes yet.",
  showOlder: "Show older",
  historyOffline: "The history needs the internet. Notes save as usual.",
  historyFailed: "Could not load the history. Try again in a moment.",
  changedLayout: "I changed the layout of the tables.",
  hiddenNotes: ({ page, section, column, notes }: Hidden) => {
    const what = column
      ? `The column »${column}« in »${section ?? page}«`
      : section
        ? `The section »${section}« of »${page}«`
        : `The tab »${page}«`;
    return `${what} is hidden now (${notes} ${notes === 1 ? "entry" : "entries"}). Nothing was deleted: the entries come back when you undo this change.`;
  },
  undoChange: "Undo this change",
  undone: "This change was undone. Both versions are kept in the history.",
  undoMoved:
    "Not undone: the layout changed again in the meantime. Earlier versions are in the History.",
  copyIntro:
    "You can also save a copy of all notes with their whole history. The tables in it open in Excel, without this app.",
  saveCopy: "Save a copy to disk",
  savingCopy: "Preparing the copy…",
  copySaved: (name: string) => `The copy is saved as ${name}, usually in the Downloads folder.`,
  copyPartial: "The server could not be reached, so it holds only what is on this device.",
  copyFailed: "Could not save the copy. Please try again.",
  unsent: (count: number, since: string) =>
    `Changes not sent yet: ${count}, the oldest from ${since}.`,
};

export type Strings = typeof pl;
export const STRINGS: Record<Lang, Strings> = { pl, en };
