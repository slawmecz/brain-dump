import type { Lang } from "../core/dates";

const pl = {
  appName: "Notatki",
  day: "Dzień",
  year: "Rok",
  previous: "Wcześniej",
  next: "Dalej",
  today: "Dziś",
  total: "Razem",
  newItem: "dopisz nową pozycję",
  newRow: "dopisz",
  noGroup: "Bez kategorii",
  offline: "Brak internetu – wszystko zapisuje się na tym komputerze",
  syncFailed: "Nie udało się wysłać zmian – spróbuję ponownie",
  notSaved:
    "Ten komputer nie może zapisać notatek – nie zamykaj aplikacji, dopóki nie wyśle ich na serwer",
  signedOut: "Zaloguj się ponownie, żeby zapisywać na serwerze",
  refused:
    "Jedna z notatek jest za długa, żeby zapisać ją na serwerze – jest tylko na tym komputerze",
  signIn: "Zaloguj się",
  signInText: "Zaloguj się kontem Google. Potem aplikacja pamięta Cię na tym urządzeniu.",
  inviteNeeded: "To konto nie ma jeszcze zaproszenia. Poproś o link z zaproszeniem.",
  loginFailed: "Logowanie się nie udało. Spróbuj jeszcze raz.",
  otherAccount:
    "Na tym komputerze są notatki konta {email}, które nie zostały jeszcze wysłane. Zaloguj się tym kontem.",
  loading: "Wczytuję…",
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
};

const en: typeof pl = {
  appName: "Notes",
  day: "Day",
  year: "Year",
  previous: "Earlier",
  next: "Later",
  today: "Today",
  total: "Total",
  newItem: "add a new item",
  newRow: "add",
  noGroup: "No category",
  offline: "Offline – everything is saved on this device",
  syncFailed: "Could not send changes – will try again",
  notSaved: "This device can't save notes – keep the app open until it has sent them to the server",
  signedOut: "Sign in again to save to the server",
  refused: "A note is too long to save to the server – it is only on this device",
  signIn: "Sign in",
  signInText: "Sign in with Google. The app then remembers you on this device.",
  inviteNeeded: "This account has no invite yet. Ask for an invite link.",
  loginFailed: "Sign-in failed. Please try again.",
  otherAccount:
    "This device has notes of {email} that were not sent yet. Sign in with that account.",
  loading: "Loading…",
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
};

export type Strings = typeof pl;
export const STRINGS: Record<Lang, Strings> = { pl, en };
