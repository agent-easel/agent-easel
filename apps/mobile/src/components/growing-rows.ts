export const FIRST_ROWS = 20;
const MORE_ROWS = 5;
const SCREENS_AHEAD = 2;

interface ScrollPosition {
  readonly offset: number;
  readonly viewport: number;
  readonly content: number;
}

const nearsEnd = ({ offset, viewport, content }: ScrollPosition) =>
  content - offset - viewport < viewport * SCREENS_AHEAD;

export const rowsMountedAt = (mounted: number, position: ScrollPosition) =>
  nearsEnd(position) ? mounted + MORE_ROWS : mounted;
