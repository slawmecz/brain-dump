import type { ComponentChildren, RefObject } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import type { Field } from "../core/layout";
import { normalizeTime } from "../core/values";

/** Rough width of a column in em: enough for its values and for its header. */
export function fieldEm(field: Pick<Field, "type" | "width" | "formula" | "label">): number {
  const typical =
    field.type === "time" ? 5 : field.type === "mark" ? 1 : field.type === "date" ? 9 : 4;
  const chars = Math.max(
    field.width ?? (field.type === "text" || !field.type ? 10 : typical),
    field.label.length,
  );
  return chars * 0.56 + 0.6;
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
  multiline?: boolean;
  onFocus?: () => void;
}

export function CellInput({ value, onChange, type, label, multiline, onFocus }: CellProps) {
  const numeric = type === "number" || type === "time";
  const common = {
    class: `cell ${type ?? "text"}`,
    value,
    "aria-label": label,
    spellcheck: false,
    onFocus,
    onKeyDown: moveFocus,
    onBlur: (e: Event) => {
      const text = (e.currentTarget as HTMLInputElement).value;
      const tidy =
        type === "time" ? normalizeTime(text) : type === "mark" && text === "x" ? "×" : text;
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
        onInput={(e) => {
          grow(e.currentTarget);
          onChange(e.currentTarget.value);
        }}
      />
    );
  }
  return (
    <input
      {...common}
      size={1}
      inputMode={numeric ? "decimal" : undefined}
      autoComplete="off"
      onInput={(e) => onChange(e.currentTarget.value)}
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
}) {
  return (
    <button type="button" class={props.pressed ? "pressed" : undefined} onClick={props.onClick}>
      {props.children}
    </button>
  );
}
