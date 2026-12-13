import { it, expect } from "vitest";
import { containsMention, mentionAt } from "./mentions";

it("finds a Unicode mention at the caret without consuming following text", () => {
  expect(mentionAt("Hi @José please", 8)).toEqual({ query: "José", start: 3 });
  expect(mentionAt("(@李", 3)).toEqual({ query: "李", start: 1 });
  expect(mentionAt("@", 1)).toEqual({ query: "", start: 0 });
});

it("ignores email addresses, removed handles, and name prefixes", () => {
  expect(mentionAt("hello@company", 13)).toBeNull();
  expect(containsMention("hello@company", "company")).toBe(false);
  expect(containsMention("@Anaïs", "Ana")).toBe(false);
  expect(containsMention("Thanks Ana!", "Ana")).toBe(false);
});

it("treats punctuation in a display name literally", () => {
  expect(containsMention("cc @A. Li (PM)!", "A. Li (PM)")).toBe(true);
  expect(containsMention("cc @Ax Li", "A. Li")).toBe(false);
});
