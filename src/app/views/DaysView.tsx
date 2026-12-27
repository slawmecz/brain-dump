import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { addMonths, compareMonths, MONTH_NAMES, WEEKDAYS, type YearMonth } from "../../core/dates";
import { monthTable, type Day } from "../../core/days";
import type { PageOf } from "../../core/layout";
import type { ViewProps } from "./props";
import { Button, CellInput, fieldEm, remPx, Toolbar, useWidth } from "../ui";

/** How many months fit, and where to start: the half year like a paper planner, or ending today. */
export function monthsWindow(today: Day, count: number): YearMonth {
  if (count >= 12) return { year: today.year, month: 1 };
  if (count >= 6) return { year: today.year, month: today.month <= 6 ? 1 : 7 };
  return addMonths(today, 1 - count);
}

export function DaysView({ page, store, lang, today, t }: ViewProps<PageOf<"days">>) {
  const ref = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const [start, setStart] = useState<YearMonth | null>(null);

  const monthEm = 1.8 + page.fields.reduce((sum, f) => sum + fieldEm(f), 0);
  const count = Math.min(12, Math.max(1, Math.floor((width - 3 * remPx()) / (monthEm * remPx()))));
  const first = start ?? monthsWindow(today, count);
  const months = Array.from({ length: count }, (_, i) => addMonths(first, i));
  const years = [...new Set(months.map((m) => String(m.year)))];

  useEffect(() => {
    void store.loadYears(years);
  }, [years.join()]);

  useLayoutEffect(() => {
    scroller.current
      ?.querySelector("td.today")
      ?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [first.year, first.month, count]);

  const tables = months.map((m) => monthTable(page, store.sheet, m.year, m.month, today, lang));
  const showsToday = months.some((m) => compareMonths(m, today) === 0);
  const fields = page.fields;
  const empty = () => fields.map((f) => <td key={f.id} class="none" />);

  return (
    <div class="page" ref={ref}>
      <Toolbar>
        <Button onClick={() => setStart(addMonths(first, -1))}>◀ {t.previous}</Button>
        <Button onClick={() => setStart(addMonths(first, 1))}>{t.next} ▶</Button>
        {!showsToday && <Button onClick={() => setStart(null)}>{t.today}</Button>}
      </Toolbar>
      <div class="scroll" ref={scroller}>
        <table class="grid days">
          <colgroup>
            <col class="daynum" />
            {tables.map((tb) => [
              <col class="wd" key={`${tb.year}-${tb.month}`} />,
              ...fields.map((f) => (
                <col key={`${tb.year}-${tb.month}-${f.id}`} style={{ width: `${fieldEm(f)}em` }} />
              )),
            ])}
          </colgroup>
          <thead>
            <tr>
              <th class="daynum" rowSpan={2 + tables[0].top.length}>
                {t.day}
              </th>
              {tables.map((tb) => (
                <th class="month" colSpan={fields.length + 1} key={`${tb.year}-${tb.month}`}>
                  {MONTH_NAMES[lang][tb.month - 1]} {tb.year}
                </th>
              ))}
            </tr>
            {tables[0].top.map((_, level) => (
              <tr class="summary" key={level}>
                {tables.map((tb) => [
                  <th class="wd first" key="wd" />,
                  ...tb.top[level].map((text, i) => <th key={fields[i].id}>{text}</th>),
                ])}
              </tr>
            ))}
            <tr class="labels">
              {tables.map(() => [
                <th class="wd first" key="wd" />,
                ...fields.map((f) => <th key={f.id}>{f.label}</th>),
              ])}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 31 }, (_, d) => (
              <tr key={d}>
                <th class="daynum">{d + 1}</th>
                {tables.map((tb) => {
                  const row = tb.rows[d];
                  if (!row) return [<td class="wd first none" key="wd" />, ...empty()];
                  const isToday =
                    tb.year === today.year && tb.month === today.month && row.day === today.day;
                  const tone = `${row.off ? " off" : ""}${isToday ? " today" : ""}`;
                  return [
                    <td class={`wd first${tone}`} key="wd">
                      {WEEKDAYS[lang][row.weekday]}
                    </td>,
                    ...fields.map((field, i) =>
                      field.formula ? (
                        <td class={`calc${tone}`} key={field.id}>
                          {row.values[i]}
                        </td>
                      ) : (
                        <td class={tone.trim() || undefined} key={field.id}>
                          <CellInput
                            value={row.values[i]}
                            type={field.type}
                            label={`${field.label} ${row.day}.${tb.month}.${tb.year}`}
                            onChange={(value) => store.set(page.id, row.key, field.id, value)}
                          />
                        </td>
                      ),
                    ),
                  ];
                })}
              </tr>
            ))}
          </tbody>
          {tables[0].bottom.length > 0 && (
            <tfoot>
              {tables[0].bottom.map((_, level) => (
                <tr class="summary" key={level}>
                  <th class="daynum" />
                  {tables.map((tb) => [
                    <td class="wd first" key="wd" />,
                    ...tb.bottom[level].map((text, i) => <td key={fields[i].id}>{text}</td>),
                  ])}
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
