import { describe, expect, it } from "vite-plus/test";

import { RevealReflectDataSchema } from "./reveal-reflect";

describe("RevealReflectDataSchema", () => {
  it("applies default ungraded reveal-and-reflect authoring settings", () => {
    expect(RevealReflectDataSchema.parse({})).toEqual({
      type: "reveal_reflect",
      requireReflectionBeforeReveal: false,
      showReset: true,
    });
  });

  it("accepts explicit boolean toggles and rejects invalid types", () => {
    expect(
      RevealReflectDataSchema.parse({
        type: "reveal_reflect",
        requireReflectionBeforeReveal: true,
        showReset: false,
      }),
    ).toEqual({
      type: "reveal_reflect",
      requireReflectionBeforeReveal: true,
      showReset: false,
    });

    expect(
      RevealReflectDataSchema.safeParse({
        type: "wrong_kind",
      }).success,
    ).toBe(false);
    expect(
      RevealReflectDataSchema.safeParse({
        requireReflectionBeforeReveal: "yes",
      }).success,
    ).toBe(false);
  });
});
