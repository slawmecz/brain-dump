import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

/** The headers public/_headers gives a path on Cloudflare Pages. */
function headersOf(path: string): string[] {
  const headers: string[] = [];
  let rule = "";
  for (const line of read("public/_headers").split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    if (!line.startsWith(" ")) rule = line.trim();
    else if (rule === path || (rule.endsWith("*") && path.startsWith(rule.slice(0, -1))))
      headers.push(line.trim());
  }
  return headers;
}

const blocked = (path: string) =>
  read("public/robots.txt")
    .split("\n")
    .filter((line) => line.startsWith("Disallow:"))
    .some((line) => path.startsWith(line.slice("Disallow:".length).trim()));

const noindex = (path: string) => headersOf(path).some((h) => /^X-Robots-Tag:.*noindex/.test(h));

describe("search engines", () => {
  it("may show the start page and the privacy page", () => {
    for (const path of ["/", "/privacy", "/prywatnosc"]) {
      expect(blocked(path)).toBe(false);
      expect(noindex(path)).toBe(false);
    }
    expect(read("index.html")).toContain(
      '<link rel="canonical" href="https://notes.slawek.page/" />',
    );
    expect(read("index.html")).toMatch(/<meta\s+name="description"\s+content="[^"]{50,160}"/);
  });

  it("describe the app and show a picture of 1200 by 630 where a link is shared", () => {
    const page = read("index.html");
    const [, data] = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page)!;
    expect(JSON.parse(data)).toMatchObject({
      "@type": "WebApplication",
      url: "https://notes.slawek.page/",
    });
    expect(page).toContain(
      '<meta property="og:image" content="https://notes.slawek.page/og.png" />',
    );
    const png = readFileSync(new URL("../public/og.png", import.meta.url));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  it("find the privacy page in both languages, each pointing to the other", () => {
    for (const file of ["public/privacy.html", "public/prywatnosc.html"]) {
      const page = read(file);
      expect(page).toContain('hreflang="en" href="https://notes.slawek.page/privacy"');
      expect(page).toContain('hreflang="pl" href="https://notes.slawek.page/prywatnosc"');
    }
    expect(read("public/sitemap.xml")).toContain("https://notes.slawek.page/prywatnosc");
  });

  it("never show a page a share link opens, and stay out of the API", () => {
    for (const path of ["/share", "/share.html"]) {
      // Not blocked in robots.txt: a search engine that can't fetch the page can't see its noindex.
      expect(blocked(path)).toBe(false);
      expect(noindex(path)).toBe(true);
    }
    expect(read("share.html")).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(blocked("/api/sync")).toBe(true);
  });
});
