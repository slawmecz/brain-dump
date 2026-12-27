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
  signedOut: "Zaloguj się ponownie, żeby zapisywać na serwerze",
  signIn: "Zaloguj się",
  signInText: "Zaloguj się kontem Google. Potem aplikacja pamięta Cię na tym urządzeniu.",
  inviteNeeded: "To konto nie ma jeszcze zaproszenia. Poproś o link z zaproszeniem.",
  loginFailed: "Logowanie się nie udało. Spróbuj jeszcze raz.",
  otherAccount:
    "Na tym komputerze są notatki konta {email}, które nie zostały jeszcze wysłane. Zaloguj się tym kontem.",
  loading: "Wczytuję…",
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
  signedOut: "Sign in again to save to the server",
  signIn: "Sign in",
  signInText: "Sign in with Google. The app then remembers you on this device.",
  inviteNeeded: "This account has no invite yet. Ask for an invite link.",
  loginFailed: "Sign-in failed. Please try again.",
  otherAccount:
    "This device has notes of {email} that were not sent yet. Sign in with that account.",
  loading: "Loading…",
};

export type Strings = typeof pl;
export const STRINGS: Record<Lang, Strings> = { pl, en };
