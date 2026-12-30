import { useEffect, useState } from "preact/hooks";

/** What Chrome and Edge give a page that can be installed. Safari and Firefox give nothing. */
interface Offer extends Event {
  prompt(): Promise<unknown>;
}

let offer: Offer | null = null;
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((watch) => watch());

/**
 * Keeps the browser's offer to install the app for the app's own button. Called before the app
 * is drawn, as the offer can come first.
 */
export function keepInstallOffer(target: EventTarget = window): void {
  target.addEventListener("beforeinstallprompt", (event) => {
    // Else Chrome on a phone shows a bar of its own as well.
    event.preventDefault();
    offer = event as Offer;
    changed();
  });
  target.addEventListener("appinstalled", () => {
    offer = null;
    changed();
  });
}

export const canInstall = () => offer !== null;

/** Opens the browser's window that installs the app. An offer can be used once. */
export async function install(): Promise<void> {
  const used = offer;
  offer = null;
  changed();
  // Refused by the browser: its own menu still installs the app.
  await used?.prompt().catch(() => undefined);
}

export function useCanInstall(): boolean {
  const [can, setCan] = useState(canInstall);
  useEffect(() => {
    const watch = () => setCan(canInstall());
    watchers.add(watch);
    watch();
    return () => void watchers.delete(watch);
  }, []);
  return can;
}
