import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  dayKey,
  daysInMonth,
  isDayOff,
  MONTH_NAMES,
  ROMAN,
  WEEKDAYS,
  weekday,
} from "../../core/dates";
import { itemMonths, itemsOf, statRows, type Item } from "../../core/items";
import type { PageOf } from "../../core/layout";
import { newRowId } from "../../core/sheet";
import { Button, CellInput, scrollToToday, Toolbar, useTodayInSight } from "../ui";
import type { ViewProps } from "./props";

/** One table for a whole year: months I-XII and the days of the chosen month, or the other way. */
export function ItemsView({ page, store, lang, numbers, today, t }: ViewProps<PageOf<"items">>) {
  const [year, setYear] = useState(today.year);
  const [month, setMonth] = useState(today.month);
  const scroller = useRef<HTMLDivElement>(null);
  const n = daysInMonth(year, month);

  useEffect(() => {
    void store.loadYears([String(year)]);
  }, [year]);

  useLayoutEffect(() => {
    scrollToToday(scroller.current, "nearest");
  }, [year, month]);
  useTodayInSight(scroller);

  const items = itemsOf(page, store.sheet);
  const stats = statRows(page, store.sheet, items, year, month, numbers);
  const groups = page.groups?.length ? page.groups : [{ id: "", label: "" }];
  const days = Array.from({ length: n }, (_, i) => i + 1);
  const off = days.map((d) => isDayOff(year, month, d));
  const isToday = (d: number) => year === today.year && month === today.month && d === today.day;
  const columns = 1 + 13 + n + 1;
  const last = page.months === "last";

  // A day column is as wide as its longest entry ("×" mostly, sometimes "12,5").
  const rows = store.sheet.rows(page.id);
  const dayWidth = days.map((d) => {
    const col = dayKey(year, month, d);
    let chars = 1;
    for (const item of items) chars = Math.max(chars, rows.get(item.id)?.get(col)?.length ?? 0);
    for (const stat of stats) chars = Math.max(chars, stat.days[d - 1].length);
    return Math.max(1.9, chars * 0.6 + 0.5);
  });

  const statRow = (stat: (typeof stats)[number]) => (
    <tr class="stat" key={stat.stat.label}>
      <th class="name">{stat.stat.label}</th>
      {inOrder(
        last,
        <>
          {stat.months.slice(1).map((text, m) => (
            <td key={m}>{text}</td>
          ))}
          <td class="year">{stat.months[0]}</td>
        </>,
        <>
          {stat.days.map((text, i) => (
            <td class={off[i] ? "off" : undefined} key={i}>
              {text}
            </td>
          ))}
          <td class="year">{stat.months[month]}</td>
        </>,
      )}
    </tr>
  );

  return (
    <div class="page">
      <Toolbar>
        <Button onClick={() => setYear(year - 1)}>◀ {year - 1}</Button>
        <Button onClick={() => setYear(year + 1)}>{year + 1} ▶</Button>
        {(year !== today.year || month !== today.month) && (
          <Button
            onClick={() => {
              setYear(today.year);
              setMonth(today.month);
            }}
          >
            {t.today}
          </Button>
        )}
      </Toolbar>
      <div class="scroll" ref={scroller}>
        <table class="grid items">
          <colgroup>
            <col class="itemname" />
            {inOrder(
              last,
              <>
                {ROMAN.map((roman) => (
                  <col class="mon" key={roman} />
                ))}
                <col class="mon" />
              </>,
              <>
                {days.map((d, i) => (
                  <col key={d} style={{ width: `${dayWidth[i]}em` }} />
                ))}
                <col class="mon" />
              </>,
            )}
          </colgroup>
          <thead>
            <tr>
              <th class="name corner" rowSpan={2}>
                {page.title} {year}
              </th>
              {inOrder(
                last,
                <>
                  {ROMAN.map((roman, m) => (
                    <th class={m + 1 === month ? "chosen" : undefined} rowSpan={2} key={roman}>
                      <button type="button" class="pick" onClick={() => setMonth(m + 1)}>
                        {roman}
                      </button>
                    </th>
                  ))}
                  <th rowSpan={2} class="year">
                    {t.year}
                  </th>
                </>,
                <>
                  {days.map((d, i) => (
                    <th
                      class={
                        `${off[i] ? "off" : ""}${isToday(d) ? " today" : ""}`.trim() || undefined
                      }
                      key={d}
                    >
                      {d}
                    </th>
                  ))}
                  <th rowSpan={2} class="year">
                    {MONTH_NAMES[lang][month - 1]}
                  </th>
                </>,
              )}
            </tr>
            <tr class="weekdays">
              {days.map((d, i) => (
                <th class={off[i] ? "off" : undefined} key={d}>
                  {WEEKDAYS[lang][weekday(year, month, d)]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stats.filter((s) => s.stat.at === "top").map(statRow)}
            {groups.map((group) => (
              <GroupRows
                key={group.id}
                {...{ page, store, numbers, t, year, month, days, off, columns, last }}
                group={group}
                items={items.filter((item) => item.group === group.id || !page.groups?.length)}
                showHeader={groups.length > 1 || !!group.label}
              />
            ))}
            {stats.filter((s) => s.stat.at !== "top").map(statRow)}
          </tbody>
        </table>
      </div>
      {page.note && <p class="note">{page.note}</p>}
    </div>
  );
}

interface GroupProps extends Omit<ViewProps<PageOf<"items">>, "today" | "lang"> {
  group: { id: string; label: string };
  items: Item[];
  year: number;
  month: number;
  days: number[];
  off: boolean[];
  columns: number;
  last: boolean;
  showHeader: boolean;
}

/** The twelve months with the year, and the days with the month's total, in the page's order. */
const inOrder = (last: boolean, months: VNode, days: VNode) => (
  <>
    {last ? days : months}
    {last ? months : days}
  </>
);

function GroupRows(props: GroupProps) {
  const { page, store, numbers, t, group, items, year, month, days, off, columns, last } = props;
  const { showHeader } = props;
  // The empty last row already has the id its item will get, so typing into it keeps the cursor.
  // A row added here and emptied again, letter by letter, gives its id back for the same reason.
  const rows = store.sheet.rows(page.id);
  const next = useRef(newRowId());
  const added = useRef("");
  if (items.some((item) => item.id === next.current)) next.current = newRowId();
  else if (added.current && !rows.has(added.current)) {
    next.current = added.current;
    added.current = "";
  }
  const nextId = next.current;

  const addItem = (name: string) => {
    added.current = nextId;
    store.set(page.id, nextId, "name", name);
    if (group.id) store.set(page.id, nextId, "group", group.id);
  };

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
    const cells = rows.get(item.id) ?? new Map<string, string>();
    const months = itemMonths(item, cells, year, numbers);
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
        {inOrder(
          last,
          <>
            {months.slice(1).map((text, m) => (
              <td class="calc" key={m}>
                {text}
              </td>
            ))}
            <td class="year">{months[0]}</td>
          </>,
          <>
            {days.map((d, i) => {
              const col = dayKey(year, month, d);
              return (
                <td class={off[i] ? "off" : undefined} key={d}>
                  <CellInput
                    value={cells.get(col) ?? ""}
                    type="mark"
                    label={`${item.name} ${d}.${month}`}
                    numbers={numbers}
                    onChange={(value) => store.set(page.id, item.id, col, value)}
                  />
                </td>
              );
            })}
            <td class="year">{months[month]}</td>
          </>,
        )}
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
          onChange={addItem}
        />
      </th>
      {inOrder(
        last,
        <>
          {ROMAN.map((_, m) => (
            <td class="calc" key={m} />
          ))}
          <td class="year" />
        </>,
        <>
          {days.map((d, i) => (
            <td class={off[i] ? "off" : undefined} key={d} />
          ))}
          <td class="year" />
        </>,
      )}
    </tr>,
  );
  return <>{out}</>;
}
