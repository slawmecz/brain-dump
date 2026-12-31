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

/**
 * An iPhone or an iPad, where an app is installed only from the Share menu. An iPad asks for
 * pages as a Mac does, but a Mac has no touch screen.
 */
export const fromShareMenu = ({ userAgent, maxTouchPoints }: Navigator) =>
  /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);

/** The app opened from its own icon, in a window of its own. */
const ownWindow = () => matchMedia("(display-mode: standalone)");

/**
 * How the app can be installed here: by the browser's own window ("offer"), by steps the app
 * shows ("steps"), or not at all, as when it runs installed already.
 */
function installing(): "offer" | "steps" | null {
  if (ownWindow().matches || (navigator as { standalone?: boolean }).standalone) return null;
  if (canInstall()) return "offer";
  return fromShareMenu(navigator) ? "steps" : null;
}

/**
 * The app's own button that installs it, shown only where it can be installed. Where the browser
 * can't do it with one click, the button shows the steps instead.
 */
export function useInstallButton() {
  const [how, setHow] = useState(installing);
  const [steps, setSteps] = useState(false);
  useEffect(() => {
    const watch = () => setHow(installing());
    const mode = ownWindow();
    watchers.add(watch);
    mode.addEventListener("change", watch);
    watch();
    return () => {
      watchers.delete(watch);
      mode.removeEventListener("change", watch);
    };
  }, []);
  return {
    shown: how !== null,
    /** For the steps, the button opens and closes them. */
    pressed: how === "steps" ? steps : undefined,
    steps: how === "steps" && steps,
    press: () => (how === "offer" ? void install() : setSteps((open) => !open)),
  };
}
