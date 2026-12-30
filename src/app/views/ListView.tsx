import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { addMonths, compareMonths, MONTH_NAMES, monthKey, type YearMonth } from "../../core/dates";
import type { Field, PageOf } from "../../core/layout";
import {
  groupRows,
  listRows,
  listSummaries,
  monthFieldValues,
  monthRowId,
  type ListRow,
} from "../../core/list";
import { newRowId } from "../../core/sheet";
import { Button, CellInput, fieldEm, fitColumns, Toolbar, useWidth } from "../ui";
import type { ViewProps } from "./props";

type ListPage = PageOf<"list">;

const isLong = (f: Field) => (f.type ?? "text") === "text" && (f.width ?? 10) >= 20;

/**
 * A list of rows in the order they were written (recipes, products, car notes),
 * optionally grouped by a category column, and for monthly lists one page per month.
 */
export function ListView({ page, store, lang, numbers, today, t }: ViewProps<ListPage>) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const [month, setMonth] = useState<YearMonth>(today);
  // Rows being edited keep their place until the cursor leaves the table.
  // null marks a row that was just added at the bottom.
  const [pinned, setPinned] = useState<ReadonlyMap<string, string | null>>(new Map());
  const next = useRef(newRowId());
  const monthId = page.monthly ? monthKey(month.year, month.month) : undefined;
  const rowId = (id: string) => (monthId ? monthRowId(monthId, id) : id);

  useEffect(() => {
    if (page.monthly) void store.loadYears([String(month.year)]);
  }, [month.year]);

  const rows = listRows(page, store.sheet, numbers, monthId);
  const ids = new Set(rows.map((r) => r.id));
  if (ids.has(rowId(next.current))) next.current = newRowId();
  const newId = rowId(next.current);

  const fields = page.fields;
  const blank = (id: string): ListRow => ({
    id,
    values: fields.map(() => ""),
    numbers: fields.map(() => null),
  });
  const phantoms = [...pinned.keys()]
    .filter((id) => !ids.has(id) && id !== newId && (!monthId || id.startsWith(`${monthId}/`)))
    .map(blank);
  const all = [...rows, ...phantoms].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const added = all.filter((r) => pinned.get(r.id) === null);
  const stays = new Map<string, string>();
  for (const [id, group] of pinned) if (group !== null) stays.set(id, group);
  const groups = groupRows(
    page,
    all.filter((r) => pinned.get(r.id) !== null),
    stays,
  );
  const bottom = listSummaries(page, rows, numbers);
  const grouped = !!page.groupBy;

  const pin = (id: string, group: string | null) =>
    setPinned((p) => (p.has(id) ? p : new Map(p).set(id, group)));

  const rowView = (row: ListRow, group: string | null, n: number) => (
    <tr key={row.id}>
      {fields.map((f, i) =>
        f.formula ? (
          <td class="calc" key={f.id}>
            {row.values[i]}
          </td>
        ) : (
          <td key={f.id}>
            <CellInput
              value={row.values[i]}
              type={f.type}
              label={`${f.label} ${n}`}
              numbers={numbers}
              multiline={isLong(f)}
              onFocus={() => pin(row.id, group)}
              onChange={(value) => store.set(page.id, row.id, f.id, value)}
            />
          </td>
        ),
      )}
    </tr>
  );

  // One flat list of rows: a row that moves (the new one, once typed in) keeps its
  // element and so keeps the cursor.
  const body: VNode[] = [];
  let n = 0;
  for (const group of groups) {
    if (grouped && group.rows.length > 0) {
      body.push(
        <tr class="group" key={`group:${group.name.toLocaleLowerCase("pl")}`}>
          <th colSpan={fields.length}>
            <span>{group.name || t.noGroup}</span>
          </th>
        </tr>,
      );
    }
    for (const row of group.rows) body.push(rowView(row, group.name, ++n));
  }
  for (const row of added) body.push(rowView(row, null, ++n));
  body.push(
    <tr key={newId} class="new">
      {fields.map((f) =>
        f.formula ? (
          <td class="calc" key={f.id} />
        ) : (
          <td key={f.id}>
            <CellInput
              value=""
              type={f.type}
              label={`${f.label} ${t.newRow}`}
              numbers={numbers}
              multiline={isLong(f)}
              onFocus={() => pin(newId, null)}
              onChange={(value) => store.set(page.id, newId, f.id, value)}
            />
          </td>
        ),
      )}
    </tr>,
  );

  const isNow = compareMonths(month, today) === 0;
  const dataEm = fields.reduce((sum, f) => sum + fieldEm(f), 0);
  const colWidth = fitColumns(width, 0, dataEm) ?? ((em: number) => `${em}em`);

  return (
    <div class="page" ref={ref}>
      {page.monthly && (
        <Toolbar>
          <Button onClick={() => setMonth(addMonths(month, -1))}>◀ {t.previous}</Button>
          <span class="title">
            {MONTH_NAMES[lang][month.month - 1]} {month.year}
          </span>
          <Button onClick={() => setMonth(addMonths(month, 1))}>{t.next} ▶</Button>
          {!isNow && <Button onClick={() => setMonth(today)}>{t.today}</Button>}
        </Toolbar>
      )}
      <div class="scroll">
        {monthId && page.monthFields?.length ? (
          <MonthFields {...{ page, store, numbers }} month={monthId} />
        ) : null}
        <table
          class="grid list"
          onFocusOut={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPinned(new Map());
          }}
        >
          <colgroup>
            {fields.map((f) => (
              <col key={f.id} style={{ width: colWidth(fieldEm(f)) }} />
            ))}
          </colgroup>
          <thead>
            <tr class="labels">
              {fields.map((f) => (
                <th key={f.id}>{f.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>{body}</tbody>
          {bottom.length > 0 && rows.length > 0 && (
            <tfoot>
              {bottom.map((texts, level) => (
                <tr class="summary" key={level}>
                  {texts.map((text, i) => (
                    <td key={fields[i].id}>{text}</td>
                  ))}
                </tr>
              ))}
            </tfoot>
          )}
        </table>
      </div>
      {page.note && <p class="note">{page.note}</p>}
    </div>
  );
}

function MonthFields({
  page,
  store,
  numbers,
  month,
}: Pick<ViewProps<ListPage>, "page" | "store" | "numbers"> & { month: string }) {
  const fields = page.monthFields ?? [];
  const values = monthFieldValues(page, store.sheet, month, numbers);
  // A few numbers: on a narrow phone the columns get narrower and their labels wrap.
  const ems = fields.map(fieldEm);
  const total = ems.reduce((sum, em) => sum + em, 0);
  return (
    <table class="grid monthfields" style={{ width: `min(${total}em, 100%)` }}>
      <colgroup>
        {fields.map((f, i) => (
          <col key={f.id} style={{ width: `${(100 * ems[i]) / total}%` }} />
        ))}
      </colgroup>
      <thead>
        <tr class="labels">
          {fields.map((f) => (
            <th key={f.id}>{f.label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          {fields.map((f, i) =>
            f.formula ? (
              <td class="calc" key={f.id}>
                {values[i]}
              </td>
            ) : (
              <td key={f.id}>
                <CellInput
                  value={values[i]}
                  type={f.type}
                  label={f.label}
                  numbers={numbers}
                  onChange={(value) => store.set(page.id, month, f.id, value)}
                />
              </td>
            ),
          )}
        </tr>
      </tbody>
    </table>
  );
}
