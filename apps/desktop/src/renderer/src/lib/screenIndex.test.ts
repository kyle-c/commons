import { describe, expect, it } from "vitest";
import { screenIndex, stepIndex } from "./screenIndex";

const frames = [
  { title: "New card", x: 300, y: 0, routePath: "/payments/new" },
  { title: "Card", x: 0, y: 510, stateLabel: "Declined" },
  { title: "Activity", x: 0, y: 0, section: "Crédito" },
];

describe("Screen browser", () => {
  it("uses canvas order without changing the original frame order", () => {
    expect(screenIndex(frames, "")).toEqual([frames[2], frames[0], frames[1]]);
    expect(frames[0].title).toBe("New card");
  });
  it("ranks titles, indexes metadata and keeps the frame identity", () => {
    expect(screenIndex(frames, "card")).toEqual([frames[1], frames[0]]);
    expect(screenIndex(frames, "credito act")[0]).toBe(frames[2]);
    expect(screenIndex(frames, "declined")[0]).toBe(frames[1]);
    expect(screenIndex(frames, "/payments")[0]).toBe(frames[0]);
    expect(screenIndex(frames, "missing")).toEqual([]);
  });
  it("wraps while browsing without selecting a missing item", () => {
    expect(stepIndex(0, -1, 8)).toBe(7);
    expect(stepIndex(7, 1, 8)).toBe(0);
    expect(stepIndex(0, -1, 1)).toBe(0);
    expect(stepIndex(0, 1, 0)).toBe(-1);
  });
});
