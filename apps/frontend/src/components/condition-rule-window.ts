import { useCallback, useState, useSyncExternalStore } from "react";
import type { ConditionRule } from "@agent-easel/contracts";

const OVERSCAN = 4;

function expectedHeight({ checks }: ConditionRule) {
  const rows = checks.reduce(
    (height, check) => height + ("phrases" in check || check.kind === "source" ? 68 : 36),
    0,
  );
  return 117 + rows + (checks.length > 1 ? 32 : 0);
}

function useRowHeights() {
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [observer] = useState(
    () =>
      new ResizeObserver((entries) => {
        const measured = entries.flatMap(({ target, borderBoxSize: [size] }) => {
          const id = target instanceof HTMLElement ? target.dataset.ruleId : undefined;
          return id && size?.blockSize ? [[id, size.blockSize] as const] : [];
        });
        setHeights((current) =>
          measured.some(([id, height]) => current.get(id) !== height)
            ? new Map([...current, ...measured])
            : current,
        );
      }),
  );
  const measure = useCallback(
    (row: HTMLElement | null) => {
      if (!row) return undefined;
      observer.observe(row);
      return () => observer.unobserve(row);
    },
    [observer],
  );
  return { heights, measure };
}

const listOffset = (scroller: HTMLElement, list: HTMLElement) =>
  list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;

function rowAt(tops: readonly number[], offset: number) {
  let low = 0;
  let high = tops.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (tops[middle]! <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

function shownRows(
  scroller: HTMLElement | null,
  list: HTMLElement | null,
  tops: readonly number[],
) {
  const count = tops.length - 1;
  if (!scroller || !list) return `0:${Math.min(count, OVERSCAN * 3)}`;
  const from = scroller.scrollTop - listOffset(scroller, list);
  const start = Math.max(0, rowAt(tops, from) - OVERSCAN);
  const end = Math.min(count, rowAt(tops, from + scroller.clientHeight) + 1 + OVERSCAN);
  return `${Math.min(start, end)}:${end}`;
}

export function useRuleWindow(
  scroller: HTMLElement | null,
  list: HTMLElement | null,
  rules: readonly ConditionRule[],
) {
  const { heights, measure } = useRowHeights();
  const tops = [0];
  for (const [index, rule] of rules.entries())
    tops.push(tops[index]! + (heights.get(rule.id) ?? expectedHeight(rule)));
  const shown = useSyncExternalStore(
    (changed) => {
      if (!scroller) return () => {};
      scroller.addEventListener("scroll", changed, { passive: true });
      const observer = new ResizeObserver(changed);
      observer.observe(scroller);
      return () => {
        scroller.removeEventListener("scroll", changed);
        observer.disconnect();
      };
    },
    () => shownRows(scroller, list, tops),
  );
  const [start = 0, end = 0] = shown.split(":").map(Number);
  function reveal(index: number) {
    if (!scroller || !list) return;
    const offset = listOffset(scroller, list);
    const top = offset + tops[index]!;
    const bottom = offset + tops[index + 1]!;
    if (top < scroller.scrollTop || bottom - top > scroller.clientHeight)
      scroller.scrollTo({ top });
    else if (bottom > scroller.scrollTop + scroller.clientHeight)
      scroller.scrollTo({ top: bottom - scroller.clientHeight });
  }
  return { start, end, tops, height: tops.at(-1)!, measure, reveal };
}
