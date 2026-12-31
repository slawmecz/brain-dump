import { describe, expect, it, vi } from "vitest";
import { canInstall, fromShareMenu, install, keepInstallOffer } from "./install";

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

  it("knows an iPhone and an iPad, where an app is installed from the Share menu", () => {
    const device = (userAgent: string, maxTouchPoints = 0) =>
      ({ userAgent, maxTouchPoints }) as Navigator;
    const safari = "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5";
    const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0";
    expect(
      fromShareMenu(device(`Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) ${safari}`, 5)),
    ).toBe(true);
    // An iPad asks for pages as a Mac does, but it has a touch screen.
    const mac = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${safari} Safari/605.1.15`;
    expect(fromShareMenu(device(mac, 5))).toBe(true);
    expect(fromShareMenu(device(mac))).toBe(false);
    expect(fromShareMenu(device(`Mozilla/5.0 (Linux; Android 15; Pixel 9) ${chrome}`, 5))).toBe(
      false,
    );
    expect(fromShareMenu(device(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome}`))).toBe(
      false,
    );
  });
});
