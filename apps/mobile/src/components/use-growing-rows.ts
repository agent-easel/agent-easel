import { useRef, useState } from "react";
import type { ScrollEvent } from "nitro-ui-renderer";
import type { ScrollView, ScrollViewContent } from "nitro-ui-renderer/hybrids";
import { FIRST_ROWS, rowsMountedAt } from "./growing-rows.ts";

export function useGrowingRows(total: number) {
  const scroll = useRef<ScrollView>(null);
  const content = useRef<ScrollViewContent>(null);
  const [mounted, setMounted] = useState(FIRST_ROWS);
  const onScroll = ({ contentOffset }: ScrollEvent) => {
    if (!scroll.current || !content.current) return;
    setMounted(
      rowsMountedAt(mounted, {
        offset: contentOffset.y,
        viewport: scroll.current.getFrame().height,
        content: content.current.getFrame().height,
      }),
    );
  };
  return { mounted, scroll, content, onScroll: mounted < total ? onScroll : undefined };
}
