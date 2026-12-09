import { describe, expect, it } from "vitest";
import { appNames } from "../src/app-name.ts";

describe("Installable as a home-screen app: name resolution", () => {
  // Rows of the spec's "name resolution" example table, plus blank and whitespace edge cases.
  // `custom` is false only when neither var holds text: then the assets are served untouched.
  const cases: [string | undefined, string | undefined, string, string, boolean][] = [
    [undefined, undefined, "Claude sessions", "Claude", false],
    ["Studio", "St", "Studio", "St", true],
    ["Studio", undefined, "Studio", "Studio", true],
    ["  ", "St", "Claude sessions", "St", true],
    ["", "", "Claude sessions", "Claude", false],
    ["  Studio  ", "  ", "Studio", "Studio", true],
  ];
  it.each(cases)("APP_NAME=%j APP_SHORT_NAME=%j → %s / %s", (APP_NAME, APP_SHORT_NAME, name, shortName, custom) => {
    expect(appNames({ APP_NAME, APP_SHORT_NAME })).toEqual({ name, shortName, custom });
  });
});
