import { expect, it } from "vitest";
import { redactDiagnostic } from "./errorReport";

it("strips guest and OAuth links, credentials and identities before reporting errors", () => {
  const diagnostic = [
    "failed at https://example.test/g/secret?thread=123",
    "commons://auth/callback?state=secret /g/secret /preview/secret/app",
    'Bearer secret {"sessionToken":"secret"} api_key=secret',
    "/Users/person/code/app.ts account+id@example.test",
    "c75a1d8b03e9472c9f46d38a57b201aa",
  ].join("\n");
  const result = redactDiagnostic(diagnostic);
  expect(result).not.toMatch(/secret|example|person|c75a1d8b/);
  expect(result).toContain("~/code/app.ts");
});

it("keeps useful stack coordinates while removing the URL", () => {
  expect(redactDiagnostic("at list (file:///Users/name/index.js:123:45)")).toBe("at list ([url]:123:45)");
});
