import { ListChecksIcon as ListChecks } from "@phosphor-icons/react";
import { type ReactNode } from "react";

import {
  formatQuizPoints,
  formatQuizQuestionCount,
} from "@/editor/assessment/quiz/quiz-presentation";
import { useUiLocale } from "@/host/providers/UiLocaleProvider";

/**
 * Top strip of the quiz card. Brand mark + meta (`Quiz · N
 * questions · X pts`) on the left; timer (when active) on the right.
 * No actions live here — quiz-level chrome (settings / duplicate /
 * delete) is delivered through the standard block bubble menu.
 */
export function QuizHeader({
  count,
  points,
  timer,
}: {
  count: number;
  points: number;
  timer: ReactNode;
}) {
  const locale = useUiLocale();
  return (
    <header className="sc-course-quiz__header" contentEditable={false}>
      <div className="sc-course-quiz__brand">
        <span className="sc-course-quiz__brand-mark" aria-hidden>
          <ListChecks size={16} weight="regular" />
        </span>
        <span className="sc-course-quiz__brand-label">Quiz</span>
        <span className="sc-course-quiz__brand-meta">
          <span className="sc-course-quiz__brand-sep">·</span>
          <span className="sc-course-quiz__brand-count">
            {formatQuizQuestionCount(count, locale)}
          </span>
          {points > 0 ? (
            <>
              <span className="sc-course-quiz__brand-sep">·</span>
              <span className="sc-course-quiz__brand-points">
                {formatQuizPoints(points, locale)}
              </span>
            </>
          ) : null}
        </span>
      </div>
      {timer ? <div className="sc-course-quiz__header-actions">{timer}</div> : null}
    </header>
  );
}
