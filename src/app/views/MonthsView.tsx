import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MONTH_NAMES } from "../../core/dates";
import type { PageOf } from "../../core/layout";
import { monthsTable } from "../../core/months";
import { Button, CellInput, fieldEm, scrollToToday, Toolbar } from "../ui";
import type { ViewProps } from "./props";

/** Twelve months as rows, one column per person or thing (weight, meter readings). */
export function MonthsView({ page, store, lang, numbers, today, t }: ViewProps<PageOf<"months">>) {
  const [year, setYear] = useState(today.year);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void store.loadYears([String(year)]);
  }, [year]);

  useLayoutEffect(() => {
    scrollToToday(scroller.current, "nearest");
  }, [year]);

  const { rows, bottom } = monthsTable(page, store.sheet, year, numbers);
  const fields = page.fields;

  return (
    <div class="page">
      <Toolbar>
        <Button onClick={() => setYear(year - 1)}>◀ {year - 1}</Button>
        <Button onClick={() => setYear(year + 1)}>{year + 1} ▶</Button>
        {year !== today.year && <Button onClick={() => setYear(today.year)}>{t.today}</Button>}
      </Toolbar>
      <div class="scroll" ref={scroller}>
        <table class="grid months">
          <colgroup>
            <col class="monthname" />
            {fields.map((f) => (
              <col key={f.id} style={{ width: `${fieldEm(f)}em` }} />
            ))}
          </colgroup>
          <thead>
            <tr class="labels">
              <th class="name corner">{year}</th>
              {fields.map((f) => (
                <th key={f.id}>{f.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const now = year === today.year && row.month === today.month;
              return (
                <tr key={row.key}>
                  <th class={`name${now ? " today" : ""}`}>{MONTH_NAMES[lang][row.month - 1]}</th>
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
                          label={`${f.label} ${MONTH_NAMES[lang][row.month - 1]} ${year}`}
                          numbers={numbers}
                          onChange={(value) => store.set(page.id, row.key, f.id, value)}
                        />
                      </td>
                    ),
                  )}
                </tr>
              );
            })}
          </tbody>
          {bottom.length > 0 && (
            <tfoot>
              {bottom.map((texts, level) => (
                <tr class="summary" key={level}>
                  <th class="name" />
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
