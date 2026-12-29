import type { QuizSettings } from "@scaffold/contracts";

export interface QuizStartSummary {
  readonly passingRequirement: string | null;
  readonly questionCount: string;
  readonly submissionCadence: string;
  readonly timeLimit: string | null;
  readonly totalPoints: string | null;
}

/** Learner-facing facts that make starting a Quiz an informed commitment. */
export function getQuizStartSummary({
  childCount,
  locale,
  settings,
  totalPoints,
}: {
  childCount: number;
  locale: string;
  settings: QuizSettings;
  totalPoints: number;
}): QuizStartSummary {
  return {
    questionCount: formatQuizQuestionCount(childCount, locale),
    totalPoints: settings.isGraded ? formatQuizPoints(totalPoints, locale) : null,
    timeLimit: settings.timer.enabled
      ? formatQuizTimeLimit(settings.timer.durationSeconds, locale)
      : null,
    passingRequirement:
      settings.passingScore === null
        ? null
        : `Pass mark ${formatQuizPercent(settings.passingScore, locale, { maximumSignificantDigits: 17 })}`,
    submissionCadence:
      settings.reviewTiming === "after_each_answer"
        ? "Submit each answer before continuing."
        : "Submit all answers at the end.",
  };
}

export function formatQuizNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumSignificantDigits: 17 }).format(value);
}

export function formatQuizQuestionCount(count: number, locale: string): string {
  const number = formatQuizNumber(count, locale);
  return count === 1 ? `${number} question` : `${number} questions`;
}

export function formatQuizPoints(points: number, locale: string): string {
  const number = formatQuizNumber(points, locale);
  return points === 1 ? `${number} point` : `${number} points`;
}

export function formatQuizQuestionPosition(
  position: number,
  total: number,
  locale: string,
): string {
  return `Question ${formatQuizNumber(position, locale)} of ${formatQuizNumber(total, locale)}`;
}

export function formatQuizRatio(value: number, total: number, locale: string): string {
  return `${formatQuizNumber(value, locale)} / ${formatQuizNumber(total, locale)}`;
}

export function formatQuizResultPercent(score: number, locale: string): string {
  // Preserve the original score display at binary rounding boundaries.
  return formatQuizPercent(Math.round(score * 100) / 100, locale, { maximumFractionDigits: 0 });
}

function formatQuizPercent(
  score: number,
  locale: string,
  precision: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(locale, { style: "percent", ...precision }).format(score);
}

function formatQuizTimeLimit(durationSeconds: number, locale: string): string {
  const minutes = Math.floor(durationSeconds / 60);
  const seconds = durationSeconds % 60;
  const minuteNumber = formatQuizNumber(minutes, locale);
  const secondNumber = formatQuizNumber(seconds, locale);
  if (minutes === 0) return `${secondNumber}-second time limit`;
  if (seconds === 0) return `${minuteNumber}-minute time limit`;
  return `${minuteNumber}-minute ${secondNumber}-second time limit`;
}

export function formatQuizCountdown(remainingSeconds: number, locale: string): string {
  const number = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2, useGrouping: false });
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  return `${number.format(minutes)}:${number.format(seconds)}`;
}

export function formatQuizTimeAnnouncement(remainingSeconds: number, locale: string): string {
  const number = formatQuizNumber(remainingSeconds, locale);
  return remainingSeconds === 1 ? `${number} second remaining.` : `${number} seconds remaining.`;
}
