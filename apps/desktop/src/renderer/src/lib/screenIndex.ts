import { searchScore } from "./search";

interface Screen {
  title: string;
  routePath?: string;
  section?: string;
  stateLabel?: string;
  x: number;
  y: number;
}

// Keep a stable reading order across the library and the canvas, even for
// duplicates with the same name. Match route paths as well as display names.
export function screenIndex<T extends Screen>(frames: readonly T[], query: string): T[] {
  return frames
    .map((frame) => ({
      frame,
      score: searchScore(query, frame.title, [frame.routePath, frame.section, frame.stateLabel].join(" ")),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.frame.y - b.frame.y || a.frame.x - b.frame.x)
    .map(({ frame }) => frame);
}

export function stepIndex(current: number, delta: number, length: number) {
  if (!length) return -1;
  return (current + delta + length) % length;
}
