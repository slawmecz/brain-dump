import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MONTH_NAMES, ROMAN, type Lang } from "../../core/dates";
import { itemsOf, type Item } from "../../core/items";
import type { PageOf } from "../../core/layout";
import { formatAmount, itemYear, ledgerCol, ledgerTotals } from "../../core/ledger";
import { newRowId } from "../../core/sheet";
import type { Strings } from "../i18n";
import { Button, CellInput, fieldEm, scrollToToday, Toolbar } from "../ui";
import type { ViewProps } from "./props";

type LedgerPage = PageOf<"ledger">;

/** Categories as rows, a few numbers per month, totals below and a chart of one total. */
export function LedgerView({ page, store, lang, numbers, today, t }: ViewProps<LedgerPage>) {
  const [year, setYear] = useState(today.year);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void store.loadYears([String(year)]);
  }, [year]);

  useLayoutEffect(() => {
    scrollToToday(scroller.current, "nearest");
  }, [year]);

  const items = itemsOf(page, store.sheet);
  const { fieldTotals, totals } = ledgerTotals(
    page,
    store.sheet,
    items.map((i) => i.id),
    year,
    numbers,
  );
  const groups = page.groups?.length ? page.groups : [{ id: "", label: "" }];
  const fields = page.fields;
  const columns = 1 + 13 * fields.length;
  const chartIndex = (page.totals ?? []).findIndex((x) => x.id === page.chart);
  const months = Array.from({ length: 13 }, (_, i) => i);

  return (
    <div class="page">
      <Toolbar>
        <Button onClick={() => setYear(year - 1)}>◀ {year - 1}</Button>
        <Button onClick={() => setYear(year + 1)}>{year + 1} ▶</Button>
        {year !== today.year && <Button onClick={() => setYear(today.year)}>{t.today}</Button>}
      </Toolbar>
      <div class="scroll">
        <div class="wide" ref={scroller}>
          <table class="grid ledger">
            <colgroup>
              <col class="itemname" />
              {months.map((m) =>
                fields.map((f) => (
                  <col key={`${m}-${f.id}`} style={{ width: `${fieldEm(f)}em` }} />
                )),
              )}
            </colgroup>
            <thead>
              <tr>
                <th class="name corner" rowSpan={2}>
                  {page.title} {year}
                </th>
                {ROMAN.map((roman, m) => (
                  <th
                    colSpan={fields.length}
                    class={`first${year === today.year && m + 1 === today.month ? " today" : ""}`}
                    title={MONTH_NAMES[lang][m]}
                    key={roman}
                  >
                    {roman}
                  </th>
                ))}
                <th colSpan={fields.length} class="first year">
                  {t.year}
                </th>
              </tr>
              <tr class="labels">
                {months.map((m) =>
                  fields.map((f, i) => (
                    <th class={i === 0 ? "first" : undefined} key={`${m}-${f.id}`}>
                      {f.label}
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <LedgerGroup
                  key={group.id}
                  {...{ page, store, numbers, t, year, columns }}
                  group={group}
                  items={items.filter((item) => item.group === group.id || !page.groups?.length)}
                  showHeader={groups.length > 1 || !!group.label}
                />
              ))}
            </tbody>
            <tfoot>
              <tr class="summary">
                <th class="name">{t.total}</th>
                {months.map((i) => {
                  const m = i === 12 ? 0 : i + 1;
                  return fields.map((f, j) => (
                    <td class={j === 0 ? "first" : undefined} key={`${m}-${f.id}`}>
                      {formatAmount(fieldTotals[f.id][m], numbers)}
                    </td>
                  ));
                })}
              </tr>
              {(page.totals ?? []).map((total, r) => (
                <tr class="summary" key={total.id}>
                  <th class="name">{total.label}</th>
                  {months.map((i) => (
                    <td colSpan={fields.length} class="first" key={i}>
                      {formatAmount(totals[r][i === 12 ? 0 : i + 1], numbers, true)}
                    </td>
                  ))}
                </tr>
              ))}
            </tfoot>
          </table>
        </div>
        {chartIndex >= 0 && (
          <BarChart
            title={page.totals![chartIndex].label}
            values={totals[chartIndex].slice(1)}
            numbers={numbers}
          />
        )}
      </div>
      {page.note && <p class="note">{page.note}</p>}
    </div>
  );
}

interface GroupProps {
  page: LedgerPage;
  store: ViewProps<LedgerPage>["store"];
  numbers: Lang;
  t: Strings;
  year: number;
  columns: number;
  group: { id: string; label: string };
  items: Item[];
  showHeader: boolean;
}

function LedgerGroup({
  page,
  store,
  numbers,
  t,
  year,
  columns,
  group,
  items,
  showHeader,
}: GroupProps) {
  // As in the yearly tables: the empty last row already has its id, so typing keeps the cursor,
  // and a row added here and emptied again gives its id back.
  const next = useRef(newRowId());
  const added = useRef("");
  if (items.some((item) => item.id === next.current)) next.current = newRowId();
  else if (added.current && !store.sheet.rows(page.id).has(added.current)) {
    next.current = added.current;
    added.current = "";
  }
  const nextId = next.current;

  const out: VNode[] = [];
  if (showHeader) {
    out.push(
      <tr class="group" key="group">
        <th colSpan={columns}>
          <span>{group.label}</span>
        </th>
      </tr>,
    );
  }
  for (const item of items) {
    out.push(
      <tr key={item.id}>
        <th class="name">
          <CellInput
            value={item.name}
            label={item.name}
            numbers={numbers}
            multiline
            onChange={(value) => store.set(page.id, item.id, "name", value)}
          />
        </th>
        {ROMAN.map((roman, m) =>
          page.fields.map((f, i) => {
            const col = ledgerCol(year, m + 1, f.id);
            return (
              <td class={i === 0 ? "first" : undefined} key={col}>
                <CellInput
                  value={store.sheet.get(page.id, item.id, col)}
                  type="number"
                  label={`${item.name} ${roman} ${f.label}`}
                  numbers={numbers}
                  onChange={(value) => store.set(page.id, item.id, col, value)}
                />
              </td>
            );
          }),
        )}
        {page.fields.map((f, i) => (
          <td class={`year${i === 0 ? " first" : ""}`} key={f.id}>
            {formatAmount(itemYear(page, store.sheet, item.id, f.id, year, numbers), numbers)}
          </td>
        ))}
      </tr>,
    );
  }
  out.push(
    <tr key={nextId} class="new">
      <th class="name">
        <CellInput
          value=""
          label={group.label ? `${t.newItem}: ${group.label}` : t.newItem}
          placeholder={t.newItemHint}
          numbers={numbers}
          multiline
          onChange={(name) => {
            added.current = nextId;
            store.set(page.id, nextId, "name", name);
            if (group.id) store.set(page.id, nextId, "group", group.id);
          }}
        />
      </th>
      {Array.from({ length: columns - 1 }, (_, i) => {
        const first = i % page.fields.length === 0 ? "first" : "";
        const total = i >= 12 * page.fields.length ? "year" : "";
        return <td class={`${first} ${total}`.trim() || undefined} key={i} />;
      })}
    </tr>,
  );
  return <>{out}</>;
}

/**
 * One bar per month, to the right for a profit and to the left for a loss.
 * Lying bars keep the month and the amount in full-size text on any screen.
 */
function BarChart({
  title,
  values,
  numbers,
}: {
  title: string;
  values: (number | null)[];
  numbers: Lang;
}) {
  const max = Math.max(1, ...values.map((v) => Math.abs(v ?? 0)));
  const hasNegative = values.some((v) => (v ?? 0) < 0);
  const hasPositive = values.some((v) => (v ?? 0) > 0);
  const zero = hasNegative && hasPositive ? 50 : hasNegative ? 100 : 0;

  return (
    <figure class="chart" style={{ "--zero": `${zero}%` }}>
      <figcaption>{title}</figcaption>
      {values.map((v, i) => (
        <div class="bar-row" key={i}>
          <span>{ROMAN[i]}</span>
          <span class="bar-track">
            {v ? (
              <span
                class={v < 0 ? "bar minus" : "bar"}
                style={
                  v < 0
                    ? { right: `${100 - zero}%`, width: `${(-v / max) * zero}%` }
                    : { left: `${zero}%`, width: `${(v / max) * (100 - zero)}%` }
                }
              />
            ) : null}
          </span>
          <span class="bar-value">{formatAmount(v, numbers, true)}</span>
        </div>
      ))}
    </figure>
  );
}
