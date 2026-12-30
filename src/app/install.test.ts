import { describe, expect, it, vi } from "vitest";
import { canInstall, install, keepInstallOffer } from "./install";

const browser = new EventTarget();
keepInstallOffer(browser);

/** What Chrome does when the app can be installed. */
function offer(prompt = vi.fn(async () => undefined)) {
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt });
  browser.dispatchEvent(event);
  return event;
}

describe("installing the app", () => {
  it("keeps the browser's offer, without the browser's own bar, until the app is installed", () => {
    const event = offer();
    expect(canInstall()).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    browser.dispatchEvent(new Event("appinstalled"));
    expect(canInstall()).toBe(false);
  });

  it("opens the browser's window once for each offer", async () => {
    const event = offer();
    await install();
    await install();
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(canInstall()).toBe(false);
  });

  it("takes a window the browser refuses to open quietly", async () => {
    offer(vi.fn(() => Promise.reject(new Error("NotAllowedError"))));
    await expect(install()).resolves.toBeUndefined();
    expect(canInstall()).toBe(false);
  });

  it("offers nothing where the browser makes no offer", async () => {
    await install();
    expect(canInstall()).toBe(false);
  });
});
