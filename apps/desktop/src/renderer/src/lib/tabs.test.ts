import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadTabs, saveTabs } from "./tabs";
import { getRecents, pushRecent } from "./recents";

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    setItem: (key: string, value: string) => store.set(key, value),
    getItem: (key: string) => store.get(key) ?? null,
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("restores tabs and recents only for the verified account", () => {
  const tabs = [{ id: "1", name: "Private" }];
  localStorage.setItem("commons.openTabs", JSON.stringify({ tabs, active: "1" }));
  localStorage.setItem("commons.recentProjects", JSON.stringify(tabs));
  saveTabs("a", tabs, "1");
  pushRecent("a", "1", "Old name");
  pushRecent("a", "1", "Private");
  expect(getRecents("a")).toEqual(tabs);
  expect(loadTabs("a")).toEqual({ tabs, active: "1" });
  expect(loadTabs("b")).toEqual({ tabs: [], active: "home" });
  expect(getRecents("b")).toEqual([]);
});

it("falls back to Home when local data is malformed or the active tab is gone", () => {
  localStorage.setItem(
    "commons.openTabs.a",
    JSON.stringify({ tabs: [null, {}, { id: "home", name: "" }], active: "gone" })
  );
  localStorage.setItem("commons.recentProjects.a", "{");
  expect(loadTabs("a")).toEqual({ tabs: [], active: "home" });
  expect(getRecents("a")).toEqual([]);
});
