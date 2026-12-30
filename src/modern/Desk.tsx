import { useState } from "preact/hooks";
import type { Strings } from "../app/i18n";
import type { Store } from "../app/store";
import type { Lang } from "../core/dates";
import type { Layout, PageOf, Template } from "../core/layout";
import { builtInTemplates, newId, projectFrom } from "../core/starters";

export interface DeskProps {
  page: PageOf<"desk">;
  store: Store;
  lang: Lang;
  t: Strings;
  /** Saves a changed layout on the server; false when another device changed it first. */
  saveLayout: (layout: Layout) => Promise<boolean>;
}

/** The first tab. For now it is where a new project is made; the to-do list comes next. */
export function DeskPage({ page, ...rest }: DeskProps) {
  return (
    <div class="modern-page">
      <article class="column">
        <h1>{page.title}</h1>
        {page.note && <p class="note">{page.note}</p>}
        <NewProject {...rest} />
      </article>
    </div>
  );
}

/** A name, then the template to start from. Enter alone starts a plain project. */
function NewProject({ store, lang, t, saveLayout }: Omit<DeskProps, "page">) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const templates = [...builtInTemplates(lang), ...(store.layout!.templates ?? [])];

  const add = async (template: Template) => {
    const title = name.trim() || template.title;
    const project = { ...projectFrom(template, newId(title, "project")), title };
    // The layout as it is now: a sync may have brought a newer one since the desk was drawn.
    const layout = store.layout!;
    setBusy(true);
    setFailed(false);
    try {
      const saved = await saveLayout({ ...layout, pages: [...layout.pages, project] });
      if (!saved) throw new Error("The layout changed on another device");
      setName("");
      location.hash = project.id;
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class="new-project">
      <h2>{t.newProject}</h2>
      <input
        class="cell"
        value={name}
        maxLength={40}
        aria-label={t.projectName}
        placeholder={t.projectName}
        autoComplete="off"
        onInput={(e) => setName(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !busy) void add(templates.find((x) => x.id === "blank")!);
        }}
      />
      <p class="templates">
        {t.fromTemplate}
        {templates.map((template, i) => (
          <button key={i} disabled={busy} onClick={() => void add(template)}>
            {template.title}
          </button>
        ))}
      </p>
      {failed && (
        <p class="problem" role="alert">
          {t.addProjectFailed}
        </p>
      )}
    </section>
  );
}
