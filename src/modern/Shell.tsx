import { useEffect, useRef, useState } from "preact/hooks";
import type { Strings } from "../app/i18n";
import type { Page } from "../core/layout";

export interface MenuItem {
  label: string;
  /** For a panel: whether it is open. */
  pressed?: boolean;
  onClick: () => void;
}

interface RailProps {
  pages: Page[];
  current: Page | undefined;
  t: Strings;
  /** What the menu holds, asked for each time it opens: some items show only while they fit. */
  menu: () => Promise<MenuItem[]>;
}

/** The tabs of a notebook of projects, in one line, and a menu with everything else. */
export function Rail({ pages, current, t, menu }: RailProps) {
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!items) return;
    const outside = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setItems(null);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [items]);

  return (
    <nav class="rail">
      <div class="rail-tabs">
        {pages.map((p) => (
          <a
            key={p.id}
            href={`#${encodeURIComponent(p.id)}`}
            aria-current={p === current ? "page" : undefined}
          >
            {p.title}
          </a>
        ))}
      </div>
      <div class="more" ref={box} onKeyDown={(e) => e.key === "Escape" && setItems(null)}>
        <button
          aria-label={t.more}
          aria-expanded={!!items}
          onClick={async () => setItems(items ? null : await menu())}
        >
          ···
        </button>
        {items && (
          <ul>
            {items.map((item) => (
              <li key={item.label}>
                <button
                  aria-pressed={item.pressed}
                  onClick={() => {
                    setItems(null);
                    item.onClick();
                  }}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </nav>
  );
}

/** A tab of a notebook of projects: its title, the line under it and its sections. */
export function ModernPage({ page }: { page: Page }) {
  return (
    <div class="modern-page">
      <article class="column">
        <h1>{page.title}</h1>
        {page.note && <p class="note">{page.note}</p>}
        {page.kind === "project" &&
          page.sections.filter((s) => !s.hidden).map((s) => <h2 key={s.id}>{s.title}</h2>)}
      </article>
    </div>
  );
}
