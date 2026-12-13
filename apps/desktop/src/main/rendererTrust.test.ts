import { expect, it } from "vitest";
import { isRendererDocument } from "./rendererTrust";

const entry = "/Commons App/renderer/index.html";
const dev = "http://localhost:5173";
it("allows only the renderer entry with optional navigation state", () => {
  expect(isRendererDocument("file:///Commons%20App/renderer/index.html#p=abc", entry)).toBe(true);
  expect(isRendererDocument(dev + "/#p=abc", entry, dev)).toBe(true);
  for (const target of [
    "file:///Commons%20App/renderer/other.html",
    "file:///Commons%20App/renderer-extra/index.html",
    "file://remote/Commons%20App/renderer/index.html",
    dev,
    "",
  ]) {
    expect(isRendererDocument(target, entry)).toBe(false);
  }
  for (const target of [
    dev + "0",
    dev + "/preview",
    "https://localhost:5173",
    "file:///Commons%20App/renderer/index.html",
  ]) {
    expect(isRendererDocument(target, entry, dev)).toBe(false);
  }
});
