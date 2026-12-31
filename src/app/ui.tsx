import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Lang } from "../core/dates";
import type { Field, Summary } from "../core/layout";
import { listKey } from "../core/lists";
import { withLinks } from "../core/project";
import { normalizeTime, uncounted } from "../core/values";

/** Rough length of a total, as in "12,5", "6,5 h", "120 (-35)" against a plan, or "310/25,8". */
function totalChars(s: Summary): number {
  if (s.fn === "ytd") return 10;
  const extra = (text?: string) => (text ? text.length + 1 : 0);
  return (s.vs ? 12 : 5) + extra(s.unit) + extra(s.label);
}

let dateScale = 0;

/**
 * How many times wider than Segoe UI, the font the widths are set for, this browser draws a
 * date. A Mac's font is wider, and there "2026-12-02" was cut to "2026-12-…".
 */
function dateFontScale(): number {
  if (!dateScale && typeof document !== "undefined" && document.body) {
    const probe = document.createElement("span");
    // With the digits of the tables, all as wide as a nought.
    probe.style.cssText =
      "position: absolute; visibility: hidden; white-space: nowrap; font-variant-numeric: tabular-nums";
    probe.textContent = "0000-00-00";
    document.body.append(probe);
    const em = probe.getBoundingClientRect().width / parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    // Segoe UI draws it 5.11 em wide. Up to 5% more is left as it is, so that Windows keeps its
    // widths whatever its rounding.
    dateScale = em > 5.11 * 1.05 ? em / 5.11 : 1;
  }
  return dateScale || 1;
}

/** Rough width of a column in em: enough for its values, its header and its totals. */
export function fieldEm(
  field: Pick<Field, "type" | "width" | "formula" | "label" | "top" | "bottom">,
): number {
  // Without a type, a computed column shows a number, not text.
  const type = field.type ?? (field.formula ? "number" : "text");
  const typical = { text: 10, number: 4, time: 5, mark: 1, date: 10 }[type];
  const totals = [...(field.top ?? []), ...(field.bottom ?? [])].map(totalChars);
  // A date always has all its ten characters, so its column grows with a wider font.
  const perChar = type === "date" ? 0.56 * dateFontScale() : 0.56;
  // Typed values sit in a field with little padding; headers and totals in a padded cell.
  return Math.max(
    (field.width ?? typical) * perChar + 0.45,
    Math.max(field.label.length, ...totals) * 0.56 + 0.6,
  );
}

/**
 * Scrolls a table to today's cell, leaving no column or row half under the frozen first column
 * or the header: half hidden, "IV" reads "V" and "2/12,5" reads "/12,5".
 */
export function scrollToToday(box: HTMLElement | null, block: ScrollLogicalPosition) {
  const today = box?.querySelector(".today");
  const corner = box?.querySelector("thead th");
  if (!box || !today || !corner) return;
  const { width, height } = corner.getBoundingClientRect();
  const foot = box.querySelector("tfoot")?.getBoundingClientRect().height ?? 0;
  // The sticky header, footer and first column cover these parts of the box.
  box.style.scrollPadding = `${height}px 0 ${foot}px ${width}px`;
  today.scrollIntoView({ block, inline: "nearest" });

  const edge = corner.getBoundingClientRect();
  // Today is now at the right or further in, so a half column can go and leave it in view.
  const column = [...box.querySelectorAll("thead tr:first-child > th:not(:first-child)")]
    .map((th) => th.getBoundingClientRect())
    .find(({ left, right }) => left < edge.right - 1 && right > edge.right + 1);
  if (column) box.scrollLeft += column.right - edge.right;
  // A row half under the header is shown whole, unless that would push today's row out at the
  // bottom (the last month of the year, say); then it goes all the way under the header.
  const row = [...box.querySelectorAll("tbody tr")]
    .map((tr) => tr.getBoundingClientRect())
    .find(({ top, bottom }) => top < edge.bottom - 1 && bottom > edge.bottom + 1);
  if (row) {
    const end = box.getBoundingClientRect().top + box.clientTop + box.clientHeight - foot;
    const up = edge.bottom - row.top;
    if (today.getBoundingClientRect().bottom + up <= end + 1) box.scrollTop -= up;
    else box.scrollTop += row.bottom - edge.bottom;
  }
}

/**
 * Keeps today in sight when the table gets narrower, as when History opens beside it, but only
 * if it was in sight: a day scrolled to on purpose stays where it is.
 */
export function useTodayInSight(scroller: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let seen = inSight(box);
    const scrolled = () => (seen = inSight(box));
    const resized = new ResizeObserver(() => {
      if (!seen || inSight(box)) return;
      // Sideways only: the rows stay where they were.
      const top = box.scrollTop;
      scrollToToday(box, "nearest");
      box.scrollTop = top;
    });
    box.addEventListener("scroll", scrolled, { passive: true });
    resized.observe(box);
    return () => {
      box.removeEventListener("scroll", scrolled);
      resized.disconnect();
    };
  }, []);
}

/** Today's cell whole between the frozen first column and the table's right edge. */
function inSight(box: HTMLElement) {
  const today = box.querySelector(".today")?.getBoundingClientRect();
  const corner = box.querySelector("thead th")?.getBoundingClientRect();
  if (!today || !corner) return false;
  const right = box.getBoundingClientRect().left + box.clientLeft + box.clientWidth;
  return today.left >= corner.right - 1 && today.right <= right + 1;
}

export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

export const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 20;

/**
 * Column widths for a table that fills its box. The widths in em are estimates, and the box is a
 * scrollbar narrower than the page once the table scrolls down: a table a little too wide gets
 * narrower data columns, by a tenth at most, rather than a sliver to scroll sideways. Fixed
 * columns (the day and its weekday) keep their width, as their labels just fit. Null when the
 * table is too wide for that.
 */
export function fitColumns(width: number, fixedEm: number, dataEm: number) {
  const rem = remPx();
  const room = width - rem;
  const shrink = (room - fixedEm * rem) / (dataEm * rem);
  if (!dataEm || shrink >= 1) return (em: number) => `${em}em`;
  if (shrink < 0.9) return null;
  return (em: number, fixed?: boolean) => `${(100 * em * rem * (fixed ? 1 : shrink)) / room}%`;
}

/** Enter and the up and down arrows move between rows, like on paper going down a column. */
function moveFocus(event: KeyboardEvent) {
  const down = event.key === "Enter" || event.key === "ArrowDown";
  const up = event.key === "ArrowUp";
  if (!down && !up) return;
  const field = event.currentTarget as HTMLElement;
  if (field instanceof HTMLTextAreaElement && (event.key !== "Enter" || event.shiftKey)) return;
  const cell = field.closest<HTMLTableCellElement>("td, th");
  const row = cell?.parentElement as HTMLTableRowElement | null;
  if (!cell || !row) return;
  event.preventDefault();
  const rows = [...(row.closest("table")?.querySelectorAll("tr") ?? [])];
  const index = rows.indexOf(row);
  const step = up ? -1 : 1;
  for (let i = index + step; i >= 0 && i < rows.length; i += step) {
    const target = rows[i].cells[cell.cellIndex]?.querySelector<HTMLElement>("input, textarea");
    if (target) {
      target.focus();
      if (target instanceof HTMLInputElement) target.select();
      return;
    }
  }
}

// Chrome and Edge grow a textarea with its text through CSS; elsewhere it is done here.
const growByHand = typeof CSS !== "undefined" && !CSS.supports("field-sizing", "content");

function grow(el: HTMLTextAreaElement | null) {
  if (!el || !growByHand) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

interface CellProps {
  value: string;
  onChange: (value: string) => void;
  type?: Field["type"];
  label: string;
  /** How the notebook reads numbers (see numbersOf). */
  numbers: Lang;
  multiline?: boolean;
  /** Bullet points: "- " starts one and Enter the next (see core/lists.ts). Not in tables. */
  lists?: boolean;
  onFocus?: () => void;
  /** Shown while the cell is empty, such as what to write in it. */
  placeholder?: string;
}

export function CellInput(props: CellProps) {
  const { value, onChange, type, label, numbers, multiline, lists, onFocus, placeholder } = props;
  const numeric = type === "number" || type === "time";
  // Shown in red, so that a typo is not quietly left out of a total.
  const wrong = numeric && uncounted(type, value, numbers);
  // Only what was typed here is tidied up: just passing through a cell must not save its value
  // again, as that would make an old copy newer than a change made on another device.
  const typed = useRef(false);
  const input = (text: string) => {
    typed.current = true;
    onChange(text);
  };
  const common = {
    class: `cell ${type ?? "text"}${wrong ? " uncounted" : ""}`,
    value,
    "aria-label": label,
    "aria-invalid": wrong || undefined,
    placeholder,
    spellcheck: false,
    onFocus: () => {
      typed.current = false;
      onFocus?.();
    },
    onKeyDown: moveFocus,
    onBlur: (e: Event) => {
      if (!typed.current) return;
      typed.current = false;
      const text = (e.currentTarget as HTMLInputElement).value;
      // A phone writes the first letter as a capital, so "X" is a mark too.
      const tidy =
        type === "time"
          ? normalizeTime(text)
          : type === "mark" && text.toLowerCase() === "x"
            ? "×"
            : text;
      if (tidy !== text) onChange(tidy);
    },
  };
  if (multiline) {
    return (
      <textarea
        {...common}
        rows={1}
        cols={1}
        ref={grow}
        onBeforeInput={(e) => {
          const box = e.currentTarget;
          const edit = lists && listKey(e, box.value, box.selectionStart, box.selectionEnd);
          if (!edit) return;
          e.preventDefault();
          // Typed through the browser, so that Ctrl+Z takes it back like any typing. A mark that
          // goes away is deleted: put in as nothing, Safari would take the line break before it.
          box.setSelectionRange(edit.from, edit.to);
          const typed =
            edit.text || edit.from === edit.to
              ? document.execCommand("insertText", false, edit.text)
              : document.execCommand("delete");
          if (!typed) {
            box.setRangeText(edit.text);
            grow(box);
            input(box.value);
          }
          const cursor = edit.from + edit.text.length;
          box.setSelectionRange(cursor, cursor);
        }}
        onInput={(e) => {
          grow(e.currentTarget);
          input(e.currentTarget.value);
        }}
      />
    );
  }
  // A phone shows its keyboard of digits only for a time: a number box may also take a plus or
  // words, as in "900 + 1600" or "5 km slow".
  return (
    <input
      {...common}
      size={1}
      inputMode={type === "time" ? "decimal" : undefined}
      autoComplete="off"
      onInput={(e) => input(e.currentTarget.value)}
    />
  );
}

export function Toolbar({ children }: { children: ComponentChildren }) {
  return <div class="toolbar">{children}</div>;
}

export function Button(props: {
  onClick: () => void;
  children: ComponentChildren;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      class={props.pressed ? "pressed" : undefined}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

/** Text with its web addresses as links that open in a new tab; only http and https. */
export function Linked({ text }: { text: string }) {
  return (
    <>
      {withLinks(text).map((part, i) =>
        typeof part === "string" ? (
          part
        ) : (
          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">
            {part.href}
          </a>
        ),
      )}
    </>
  );
}

/** A name in a box, saved on Enter or on leaving the box; left empty, it goes back. */
export function NameBox(props: {
  value: string;
  label: string;
  big?: boolean;
  /** 40 for a name of a tab, project or section; 60 for a column. */
  max?: number;
  onSave: (name: string) => Promise<boolean>;
}) {
  const { value, label, big, max = 40, onSave } = props;
  const [text, setText] = useState(value);
  // Follows a name changed elsewhere, such as on another device. Not when the box first shows:
  // the effect runs a frame later and would undo what was typed in that frame.
  const shown = useRef(value);
  useEffect(() => {
    if (value === shown.current) return;
    shown.current = value;
    setText(value);
  }, [value]);
  return (
    <input
      class={big ? "cell name-box big" : "cell name-box"}
      value={text}
      maxLength={max}
      aria-label={label}
      autoComplete="off"
      onInput={(e) => setText(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setText(value);
      }}
      onBlur={async () => {
        const name = text.trim();
        if (!name || name === value || !(await onSave(name))) setText(value);
      }}
    />
  );
}
