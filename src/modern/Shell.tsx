import { useEffect, useRef, useState } from "preact/hooks";
import type { Strings } from "../app/i18n";
import type { Page } from "../core/layout";
import { DeskPage, type DeskProps } from "./Desk";
import { ProjectPage, type ProjectProps } from "./Project";
import { Structure } from "./Structure";

type PageProps = Omit<DeskProps & ProjectProps, "page"> & {
  page: Page;
  /** Build mode: the page's structure in place of its notes. */
  building: boolean;
  onDone: () => void;
};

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

  // Safari leaves a clicked button without the cursor, so Escape is heard on the whole page.
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setItems(null);
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);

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
      <div class="more" ref={box}>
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

/** A tab of a notebook of projects: the desk, or a project with its sections. */
export function ModernPage({ page, only, saveLayout, building, onDone, ...rest }: PageProps) {
  if (building) return <Structure page={page} saveLayout={saveLayout} onDone={onDone} {...rest} />;
  if (page.kind === "desk") return <DeskPage page={page} saveLayout={saveLayout} {...rest} />;
  if (page.kind === "project") return <ProjectPage page={page} only={only} {...rest} />;
  return null;
}
