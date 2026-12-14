import { expect, it } from "vitest";
import { fitCanvasViewport, reviewOrder, reviewViewport } from "./review";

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

it("keeps overview captions above the tool dock and centers layouts with negative coordinates", () => {
  const view = { width: 1460, height: 872 };
  const bounds = { x: -150, y: -415, width: 2200, height: 2600 };
  const { x, y, scale } = fitCanvasViewport(view, bounds);
  expect(x + (bounds.x + bounds.width / 2) * scale).toBeCloseTo(view.width / 2);
  expect(y + bounds.y * scale).toBeCloseTo(72);
  expect(y + (bounds.y + bounds.height) * scale).toBeCloseTo(view.height - 112);
});

it("caps first-paint zoom and fits wide screens in narrow windows", () => {
  const phone = { width: 390, height: 844, x: 0, y: 0 };
  expect(fitCanvasViewport({ width: 1440, height: 980 }, phone, 0.6).scale).toBe(0.6);
  const { x, scale } = fitCanvasViewport(phone, { ...phone, width: 1800 });
  expect(x).toBeGreaterThan(0);
  expect(x + 1800 * scale).toBeLessThan(phone.width);
});
