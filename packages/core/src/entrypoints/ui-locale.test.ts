import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { resolveUiLocale } from "./ports";

describe("resolveUiLocale port", () => {
  it("skips missing, malformed and unsupported preferences", () => {
    expect(resolveUiLocale(undefined, null, "", "en_US", "zz-ZZ", "fR-ca", "de")).toBe("fr-CA");
  });

  it("preserves canonical Unicode locale extensions", () => {
    expect(resolveUiLocale("AR-eg-u-nu-arab")).toBe("ar-EG-u-nu-arab");
  });

  it("has a deterministic English fallback", () => {
    expect(resolveUiLocale()).toBe("en");
    expect(resolveUiLocale(" ", "zz-ZZ")).toBe("en");
  });

  it("accepts readonly candidate lists through the ports entry point", () => {
    const candidates = ["de", null, undefined] as const;
    expectTypeOf(resolveUiLocale(...candidates)).toEqualTypeOf<string>();
    expect(resolveUiLocale(...candidates)).toBe("de");
  });
});
