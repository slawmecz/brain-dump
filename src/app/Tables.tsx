import { useState } from "preact/hooks";
import { itemsOf } from "../core/items";
import { MOST_FIELDS, MOST_PAGES, type Layout, type Page, type PageOf } from "../core/layout";
import {
  addColumn,
  addTable,
  hasColumns,
  hiddenRows,
  hideColumn,
  hideTab,
  moveColumn,
  moveRow,
  moveTab,
  renameColumn,
  renameTab,
  type ColumnType,
  type Columns,
  type NewColumn,
  type Shape,
} from "../core/tables";
import type { Strings } from "./i18n";
import type { Store } from "./store";
import { NameBox } from "./ui";

export interface TablesProps {
  /** The tab open now: its parts show in place of its table. */
  page: Page;
  store: Store;
  t: Strings;
  saveLayout: (next: Layout) => Promise<boolean>;
  /** Opens a tab, as a table just made. */
  open: (id: string) => void;
  onDone: () => void;
}

type Change = (make: (layout: Layout) => Layout | null) => Promise<boolean>;

interface PartProps extends TablesProps {
  busy: boolean;
  change: Change;
  setProblem: (text: string) => void;
}

const TYPES: ColumnType[] = ["text", "number", "time", "mark", "date"];
const SHAPES: Shape[] = ["days", "list", "months", "items"];
const blank = (): NewColumn => ({ label: "", type: "text" });

/**
 * Changing the tables of a paper notebook by hand: the open tab's name and place, its columns
 * or the rows of a whole year, and a new table. Each change is saved at once as a version of
 * the layout, so History can take it back.
 */
export function Tables(props: TablesProps) {
  const { page, store, t, saveLayout, onDone } = props;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const change: Change = async (make) => {
    // The layout as it is now: a sync may have brought a newer one since the page was drawn.
    const layout = store.layout!;
    const next = make(layout);
    if (next === layout) return false;
    if (!next) {
      setProblem(t.notPossible);
      return false;
    }
    setBusy(true);
    setProblem("");
    try {
      const saved = await saveLayout(next);
      if (!saved) setProblem(t.structureMoved);
      return saved;
    } catch {
      setProblem(t.structureFailed);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const parts: PartProps = { ...props, busy, change, setProblem };

  return (
    <div class="page build">
      <div class="building">
        <p>{t.tablesText}</p>
        <button onClick={onDone}>{t.done}</button>
      </div>
      {problem && (
        <p class="problem" role="alert">
          {problem}
        </p>
      )}
      <Tab {...parts} />
      {hasColumns(page) && <ColumnsOf {...parts} table={page} />}
      {page.kind === "items" && <RowsOf {...parts} table={page} />}
      {page.kind === "ledger" && <p>{t.byAssistant}</p>}
      <NewTable {...parts} />
    </div>
  );
}

/** A question before something is hidden. */
function Ask(props: { text: string; t: Strings; busy: boolean; yes: () => void; no: () => void }) {
  return (
    <div class="confirm">
      <p>{props.text}</p>
      <button disabled={props.busy} onClick={props.yes}>
        {props.t.yesHide}
      </button>{" "}
      <button onClick={props.no}>{props.t.cancel}</button>
    </div>
  );
}

/** The open tab: its name, left and right, hide. */
function Tab({ page, store, t, busy, change, setProblem }: PartProps) {
  const [asking, setAsking] = useState(false);
  const pages = store.layout!.pages;
  const at = pages.findIndex((p) => p.id === page.id);
  return (
    <section>
      <h2>{t.thisTab}</h2>
      <div class="part">
        <NameBox
          value={page.title}
          label={t.tabName}
          onSave={(title) => change((l) => renameTab(l, page.id, title))}
        />
        <span class="actions">
          <button
            disabled={busy || at === 0}
            aria-label={t.leftOf(page.title)}
            onClick={() => void change((l) => moveTab(l, page.id, -1))}
          >
            {t.left}
          </button>
          <button
            disabled={busy || at === pages.length - 1}
            aria-label={t.rightOf(page.title)}
            onClick={() => void change((l) => moveTab(l, page.id, 1))}
          >
            {t.right}
          </button>
          <button
            disabled={busy}
            aria-label={t.hideOf(page.title)}
            onClick={() => (pages.length < 2 ? setProblem(t.onlyTab) : setAsking(true))}
          >
            {t.hide}
          </button>
        </span>
      </div>
      {asking && (
        <Ask
          text={t.hideTabAsk(page.title)}
          t={t}
          busy={busy}
          yes={() => void change((l) => hideTab(l, page.id))}
          no={() => setAsking(false)}
        />
      )}
    </section>
  );
}

/** The columns of a table in their order, and a new one at the end. */
function ColumnsOf({ table, t, busy, change, setProblem }: PartProps & { table: Columns }) {
  const [asking, setAsking] = useState("");
  const [column, setColumn] = useState(blank);
  const { fields } = table;

  const hide = (id: string) =>
    change((l) => {
      const next = hideColumn(l, table.id, id);
      if (next === "last") setProblem(t.lastColumn);
      if (next === "used") setProblem(t.usedColumn);
      return typeof next === "string" ? l : next;
    }).then(() => setAsking(""));

  return (
    <section>
      <h2>{t.columns}</h2>
      <ul class="parts-list">
        {fields.map((f, i) => (
          <li class="part" key={f.id}>
            <NameBox
              value={f.label}
              label={t.nameOf(f.label)}
              max={60}
              onSave={(label) => change((l) => renameColumn(l, table.id, f.id, label))}
            />
            <span class="actions">
              <button
                disabled={busy || i === 0}
                aria-label={t.leftOf(f.label)}
                onClick={() => void change((l) => moveColumn(l, table.id, f.id, -1))}
              >
                {t.left}
              </button>
              <button
                disabled={busy || i === fields.length - 1}
                aria-label={t.rightOf(f.label)}
                onClick={() => void change((l) => moveColumn(l, table.id, f.id, 1))}
              >
                {t.right}
              </button>
              <button
                disabled={busy}
                aria-label={t.hideOf(f.label)}
                onClick={() => {
                  setProblem("");
                  setAsking(f.id);
                }}
              >
                {t.hide}
              </button>
            </span>
            {asking === f.id && (
              <Ask
                text={t.hideColumnAsk(f.label)}
                t={t}
                busy={busy}
                yes={() => void hide(f.id)}
                no={() => setAsking("")}
              />
            )}
          </li>
        ))}
      </ul>
      {fields.length < MOST_FIELDS && (
        <div class="new-part">
          <h3>{t.newColumn}</h3>
          <ColumnLine column={column} t={t} onChange={setColumn} />
          <button
            disabled={busy || !column.label.trim()}
            onClick={async () => {
              if (await change((l) => addColumn(l, table.id, column))) setColumn(blank());
            }}
          >
            {t.addColumn}
          </button>
        </div>
      )}
    </section>
  );
}

/** A column to make: its name, its kind, and for a number whether it adds up at the bottom. */
function ColumnLine(props: { column: NewColumn; t: Strings; onChange: (c: NewColumn) => void }) {
  const { column, t, onChange } = props;
  return (
    <div class="column-line">
      <input
        class="cell name-box"
        value={column.label}
        maxLength={60}
        aria-label={t.columnName}
        placeholder={t.columnName}
        autoComplete="off"
        onInput={(e) => onChange({ ...column, label: e.currentTarget.value })}
      />
      <select
        aria-label={t.columnType(column.label.trim() || t.columnName)}
        value={column.type}
        onChange={(e) => onChange({ ...column, type: e.currentTarget.value as ColumnType })}
      >
        {TYPES.map((type) => (
          <option key={type} value={type}>
            {t.columnTypes[type]}
          </option>
        ))}
      </select>
      {column.type === "number" && (
        <label>
          <input
            type="checkbox"
            checked={!!column.sum}
            onChange={(e) => onChange({ ...column, sum: e.currentTarget.checked })}
          />{" "}
          {t.sumBelow}
        </label>
      )}
    </div>
  );
}

/** The rows of a whole year, up and down in their group, hidden and shown again. */
function RowsOf({ table, store, t }: PartProps & { table: PageOf<"items"> }) {
  const items = itemsOf(table, store.sheet);
  const hidden = hiddenRows(table, store.sheet);
  const groups = new Map((table.groups ?? []).map((g) => [g.id, g.label]));
  const move = (id: string, by: -1 | 1) => {
    for (const [page, row, col, value] of moveRow(table, store.sheet, id, by)) {
      store.set(page, row, col, value);
    }
  };
  return (
    <section>
      <h2>{t.rows}</h2>
      {!items.length && <p>{t.noRows}</p>}
      <ul class="parts-list">
        {items.map((item) => {
          const group = items.filter((i) => i.group === item.group);
          const at = group.indexOf(item);
          const name = item.name || "…";
          return (
            <li class="part" key={item.id}>
              <span class="name">
                {name}
                {groups.size > 1 && <span class="group"> · {groups.get(item.group)}</span>}
              </span>
              <span class="actions">
                <button
                  disabled={at === 0}
                  aria-label={t.upOf(name)}
                  onClick={() => move(item.id, -1)}
                >
                  {t.up}
                </button>
                <button
                  disabled={at === group.length - 1}
                  aria-label={t.downOf(name)}
                  onClick={() => move(item.id, 1)}
                >
                  {t.down}
                </button>
                <button
                  aria-label={t.hideOf(name)}
                  onClick={() => store.set(table.id, item.id, "hidden", "1")}
                >
                  {t.hide}
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      {hidden.length > 0 && (
        <>
          <h3>{t.hiddenRows}</h3>
          <ul class="parts-list">
            {hidden.map((row) => (
              <li class="part" key={row.id}>
                <span class="name">{row.name || "…"}</span>
                <span class="actions">
                  <button
                    aria-label={t.showOf(row.name || "…")}
                    onClick={() => store.set(table.id, row.id, "hidden", "")}
                  >
                    {t.show}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** A new tab: a name, one of four kinds, and the columns of all but a whole year. */
function NewTable({ store, t, busy, change, setProblem, open, onDone }: PartProps) {
  const [title, setTitle] = useState("");
  const [shape, setShape] = useState<Shape>("days");
  const [columns, setColumns] = useState<NewColumn[]>([blank()]);
  if (store.layout!.pages.length >= MOST_PAGES) {
    return (
      <section>
        <h2>{t.newTable}</h2>
        <p>{t.tablesFull}</p>
      </section>
    );
  }

  const make = async () => {
    if (shape !== "items" && !columns.some((c) => c.label.trim())) {
      setProblem(t.tableNeedsColumn);
      return;
    }
    let made = "";
    const saved = await change((l) => {
      const next = addTable(l, title, shape, columns);
      made = next?.pages.at(-1)?.id ?? "";
      return next;
    });
    if (saved && made) {
      open(made);
      onDone();
    }
  };

  return (
    <section>
      <h2>{t.newTable}</h2>
      <input
        class="cell name-box"
        value={title}
        maxLength={40}
        aria-label={t.tableName}
        placeholder={t.tableName}
        autoComplete="off"
        onInput={(e) => setTitle(e.currentTarget.value)}
      />
      <fieldset>
        <legend>{t.tableShape}</legend>
        {SHAPES.map((s) => (
          <label key={s}>
            <input type="radio" name="shape" checked={shape === s} onChange={() => setShape(s)} />{" "}
            {t.shapes[s]}
          </label>
        ))}
      </fieldset>
      {shape !== "items" && (
        <fieldset>
          <legend>{t.columns}</legend>
          {columns.map((column, i) => (
            <ColumnLine
              key={i}
              column={column}
              t={t}
              onChange={(c) => setColumns(columns.map((old, j) => (j === i ? c : old)))}
            />
          ))}
          {columns.length < MOST_FIELDS && (
            <button onClick={() => setColumns([...columns, blank()])}>{t.oneMoreColumn}</button>
          )}
        </fieldset>
      )}
      <button disabled={busy || !title.trim()} onClick={() => void make()}>
        {t.makeTable}
      </button>
    </section>
  );
}
