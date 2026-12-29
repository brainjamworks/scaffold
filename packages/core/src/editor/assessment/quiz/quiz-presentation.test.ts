import { describe, expect, it } from "vite-plus/test";

import {
  formatQuizPoints,
  formatQuizQuestionCount,
  formatQuizRatio,
  formatQuizResultPercent,
  getQuizStartSummary,
} from "./quiz-presentation";
import { emptyQuizSettings } from "./quiz-shared";

describe("quiz presentation", () => {
  it("keeps whole English sentences with expanded locale-formatted facts", () => {
    expect(
      getQuizStartSummary({
        childCount: 1234,
        locale: "de-DE",
        settings: emptyQuizSettings({
          passingScore: 0.87525,
          timer: { enabled: true, durationSeconds: 125 },
        }),
        totalPoints: 1234.125,
      }),
    ).toEqual({
      questionCount: "1.234 questions",
      passingRequirement: "Pass mark 87,525\u00a0%",
      submissionCadence: "Submit all answers at the end.",
      timeLimit: "2-minute 5-second time limit",
      totalPoints: "1.234,125 points",
    });
  });

  it("uses English plural forms with locale-specific digits and optional summary facts", () => {
    expect(formatQuizQuestionCount(0, "ar-EG")).toBe("٠ questions");
    expect(
      getQuizStartSummary({
        childCount: 1,
        locale: "ar-EG",
        settings: emptyQuizSettings({
          isGraded: false,
          reviewTiming: "after_each_answer",
          timer: { enabled: true, durationSeconds: 1 },
        }),
        totalPoints: 1,
      }),
    ).toEqual({
      questionCount: "١ question",
      passingRequirement: null,
      submissionCadence: "Submit each answer before continuing.",
      timeLimit: "١-second time limit",
      totalPoints: null,
    });
  });

  it("preserves exact point totals and distinguishes near-perfect pass marks", () => {
    expect(formatQuizPoints(1, "en")).toBe("1 point");
    expect(formatQuizPoints(Number.MAX_SAFE_INTEGER, "en")).toBe("9,007,199,254,740,991 points");
    expect(
      getQuizStartSummary({
        childCount: 1,
        locale: "en",
        settings: emptyQuizSettings({ passingScore: 0.9999999999999998 }),
        totalPoints: 1,
      }).passingRequirement,
    ).toBe("Pass mark 99.99999999999998%");
    expect(formatQuizResultPercent(29 / 200, "en")).toBe("14%");
  });

  it("retains fractional raw scores and rounds completion percentages as before", () => {
    expect(formatQuizRatio(12.375, 14.625, "de-DE")).toBe("12,375 / 14,625");
    expect(formatQuizResultPercent(1 / 3, "de-DE")).toBe("33\u00a0%");
    expect(formatQuizResultPercent(1 / 3, "en")).toBe("33%");
  });
});
