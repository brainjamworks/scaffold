import { expect, it } from "vite-plus/test";

import { gradeAssessment } from "../src/index";

// Exercise the public runtime guards as an untyped JavaScript caller.
export function registerMalformedGradingCases({
  baseTarget,
  optionA,
  optionB,
  markerA,
  spatialTarget,
  firstPlacement,
}) {
  it("throws for a malformed spatial answer circle kind", () => {
    const target = spatialTarget();
    firstPlacement(target).geometry = {
      kind: "square",
      centerX: 20,
      centerY: 20,
      radius: 5,
    };

    expect(() => gradeAssessment(target, { kind: "spatial-placement", placements: [] })).toThrow(
      `spatial-placement answer geometry must be a circle: ${markerA}`,
    );
  });

  it("throws when spatial target and response kinds do not match", () => {
    expect(() =>
      gradeAssessment(spatialTarget(), { kind: "single-select", optionId: optionA }),
    ).toThrow(
      "gradeAssessment response kind mismatch: target is spatial-placement, response is single-select",
    );

    const mismatchedTarget = {
      ...spatialTarget(),
      interaction: {
        kind: "spatial-hotspot",
        hotspots: [],
        maxSelections: null,
      },
    };
    expect(() =>
      gradeAssessment(mismatchedTarget, { kind: "spatial-placement", placements: [] }),
    ).toThrow(
      "gradeAssessment target kind mismatch: assessment is spatial-placement, interaction is spatial-hotspot",
    );
  });

  it.each([null, undefined])("throws when the target is missing", (target) => {
    expect(() =>
      gradeAssessment(target, {
        kind: "single-select",
        optionId: optionB,
      }),
    ).toThrow("gradeAssessment target is required");
  });

  it.each([null, undefined])("throws when the response is missing", (response) => {
    const target = {
      ...baseTarget,
      interaction: {
        kind: "single-select",
        options: [{ id: optionA }, { id: optionB }],
      },
      assessment: {
        kind: "single-select",
        correctOptionId: optionB,
        feedbackByOptionId: {},
      },
    };

    expect(() => gradeAssessment(target, response)).toThrow("gradeAssessment response is required");
  });

  it("throws when the target interaction and assessment kinds are incompatible", () => {
    const target = {
      ...baseTarget,
      interaction: {
        kind: "multi-select",
        options: [{ id: optionA }, { id: optionB }],
        maxSelections: null,
      },
      assessment: {
        kind: "single-select",
        correctOptionId: optionB,
        feedbackByOptionId: {},
      },
    };

    expect(() => gradeAssessment(target, { kind: "single-select", optionId: optionB })).toThrow(
      "gradeAssessment target kind mismatch: assessment is single-select, interaction is multi-select",
    );
  });

  it("throws with the offending unknown assessment discriminator", () => {
    const target = {
      ...spatialTarget(),
      assessment: { kind: "unsupported-spatial-kind" },
    };

    expect(() => gradeAssessment(target, { kind: "spatial-placement", placements: [] })).toThrow(
      "gradeAssessment unsupported assessment kind: unsupported-spatial-kind",
    );
  });
}
