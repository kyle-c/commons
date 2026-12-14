type Point = { x: number; y: number };
type Size = { width: number; height: number };

/** Bounds include the frame headers. Leave room for section titles above
 * and the fixed-size captions and floating tool dock below. */
export function fitCanvasViewport(view: Size, bounds: Point & Size, maxScale = 1) {
  const top = Math.min(72, view.height * 0.18);
  const bottom = Math.min(112, view.height * 0.3);
  const side = Math.min(64, view.width * 0.12);
  const availableHeight = view.height - top - bottom;
  const scale = Math.max(
    0.05,
    Math.min((view.width - side * 2) / bounds.width, availableHeight / bounds.height, maxScale)
  );
  return {
    scale,
    x: view.width / 2 - (bounds.x + bounds.width / 2) * scale,
    y: top + availableHeight / 2 - (bounds.y + bounds.height / 2) * scale,
  };
}

/** Keep the entire screen beside the discussion on desktop. Narrow windows
 * use a bottom sheet instead. A free pin has no enclosing screen. */
export function reviewViewport(view: Size, point: Point, screen?: Size) {
  const compact = view.width <= 740;
  const width = compact ? view.width : view.width - 376;
  const height = compact ? view.height * 0.5 : view.height;
  const scale = screen
    ? Math.max(0.05, Math.min(1, (width - 80) / screen.width, (height - 144) / screen.height))
    : 0.8;
  return {
    x: width / 2 - (point.x + (screen?.width ?? 0) / 2) * scale,
    y: height / 2 - (point.y + (screen?.height ?? 0) / 2) * scale,
    scale,
  };
}

/** Resolving the current discussion still leaves a path to the next one. */
export function reviewOrder<T extends { _id: string; resolvedAt?: number; _creationTime: number }>(
  threads: readonly T[],
  selectedId: string | null
) {
  const open = threads.filter((t) => !t.resolvedAt).sort((a, b) => b._creationTime - a._creationTime);
  const index = open.findIndex((t) => t._id === selectedId);
  return {
    total: open.length,
    index,
    next: open.length ? open[(index + 1) % open.length] : undefined,
    previous: open.length ? open[index <= 0 ? open.length - 1 : index - 1] : undefined,
  };
}
