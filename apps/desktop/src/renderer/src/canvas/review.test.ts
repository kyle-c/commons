import { expect, it } from "vitest";
import { reviewOrder, reviewViewport } from "./review";

const recent = { _id: "b", _creationTime: 2 };
const older = { _id: "a", _creationTime: 1 };
const resolved = { _id: "c", _creationTime: 3, resolvedAt: 4 };

it("wraps open discussions newest first, without reordering the source", () => {
  const threads = [older, resolved, recent];
  expect(reviewOrder(threads, recent._id)).toEqual({ total: 2, index: 0, previous: older, next: older });
  expect(reviewOrder(threads, older._id).next).toBe(recent);
  expect(threads[0]).toBe(older);
});

it("keeps navigation possible after resolution, including the last open thread", () => {
  expect(reviewOrder([resolved, recent], resolved._id)).toEqual({
    total: 1,
    index: -1,
    next: recent,
    previous: recent,
  });
  expect(reviewOrder([resolved], null)).toEqual({ total: 0, index: -1, next: undefined, previous: undefined });
});

it("fits the screen beside the desktop panel or above the mobile sheet", () => {
  const screen = { width: 1024, height: 720 };
  const point = { x: -400, y: 300 };
  for (const [width, height, centerX, centerY] of [
    [1376, 900, 500, 450],
    [390, 800, 195, 200],
  ]) {
    const { x, y, scale } = reviewViewport({ width, height }, point, screen);
    expect(x + (point.x + screen.width / 2) * scale).toBeCloseTo(centerX);
    expect(y + (point.y + screen.height / 2) * scale).toBeCloseTo(centerY);
    expect(screen.width * scale).toBeLessThan(centerX * 2);
    expect(screen.height * scale).toBeLessThan(centerY * 2);
  }
});

it("centers an unanchored canvas pin independently of the frame list", () => {
  expect(reviewViewport({ width: 390, height: 800 }, { x: 100, y: -100 })).toEqual({ x: 115, y: 280, scale: 0.8 });
});
