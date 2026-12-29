import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { QuizAttemptStatus } from "@scaffold/contracts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { resolveAssessmentSurfaceScope } from "@/runtime/assessment/assessment-scope";
import { useAssessmentQuizFacade } from "@/runtime/assessment/runtime-facade";
import { useAssessmentStoreApi } from "@/runtime/assessment/AssessmentRuntimeProvider";

import { useQuizControlBinding } from "@/editor/assessment/quiz/quiz-control-binding";
import { getQuizSummary } from "@/editor/assessment/quiz/quiz-shared";
import { useQuizSurfaceExitGuard } from "./use-quiz-surface-exit-guard";
import {
  deriveQuizLearnerViewModel,
  isRetryableQuizSubmission,
  problemForQuizTarget,
  responseFingerprint,
  runtimeQuizActiveChildKey,
} from "@/editor/assessment/quiz/quiz-runtime-policy";

export function useQuizRuntimeController({
  editor,
  getPos,
  node,
}: {
  editor: Editor;
  getPos: () => number | undefined;
  node: ProseMirrorNode;
}) {
  const controller = useQuizRuntimeStateController({ node });
  const assessmentStore = useAssessmentStoreApi();
  useQuizControlBinding({
    editor,
    enabled: !controller.isEmpty && controller.quizFacadeStatus === "registered",
    getPos,
    groupId: controller.groupId,
    node,
    store: assessmentStore,
  });
  useQuizSurfaceExitGuard({
    editor,
    enabled: !controller.isEmpty && controller.groupId !== null,
    getPos,
    groupId: controller.groupId,
    resolveSurfaceScope: resolveAssessmentSurfaceScope,
    store: assessmentStore,
  });
  return controller;
}

/** Shared Quiz attempt/navigation behavior consumed by Block and Surface adapters. */
export function useQuizRuntimeStateController({ node }: { node: ProseMirrorNode }) {
  const quizSummary = useMemo(() => getQuizSummary(node), [node]);
  const { childCount, childKeys, isEmpty, quizViewId, settings } = quizSummary;
  const [reviewPauseChildId, setReviewPauseChildId] = useState<string | null>(null);
  const [retryResponseFingerprintByChildId, setRetryResponseFingerprintByChildId] = useState<
    Record<string, string>
  >({});
  const quizRegistration = useMemo(
    () => ({ groupId: quizViewId, targetIds: childKeys, settings }),
    [childKeys, quizViewId, settings],
  );
  const store = useAssessmentStoreApi();
  const quizFacade = useAssessmentQuizFacade(quizRegistration, !isEmpty);
  const quiz = quizFacade.attempt;
  const attemptId = quiz?.attemptId;
  const attemptKey = attemptId ? JSON.stringify([quizFacade.groupId, attemptId]) : null;
  const request =
    quizFacade.request?.attemptId !== undefined && quizFacade.request.attemptId !== attemptId
      ? null
      : quizFacade.request;
  const expiryUnconfirmed = request?.operation === "quiz-expire";
  const answerUnconfirmed = request?.status === "error" && request.answerDeliveryUnconfirmed;
  const pendingOperation = request?.status === "pending" ? request.operation : null;
  const problems = quizFacade.problemsByTargetId;
  const runtimeStatus: QuizAttemptStatus | "not_started" = quiz?.status ?? "not_started";
  const currentTargetId = quiz?.currentTargetId ?? null;
  const [runtimeActiveChildId, setRuntimeActiveChildId] = useState(currentTargetId);
  const [previousNavigation, setPreviousNavigation] = useState({
    store,
    attemptKey,
    currentTargetId,
    reviewPauseChildId,
    runtimeStatus,
  });
  if (previousNavigation.store !== store || previousNavigation.attemptKey !== attemptKey) {
    setPreviousNavigation({
      store,
      attemptKey,
      currentTargetId,
      reviewPauseChildId,
      runtimeStatus,
    });
    setReviewPauseChildId(null);
    setRetryResponseFingerprintByChildId({});
    setRuntimeActiveChildId(currentTargetId);
  } else if (
    previousNavigation.currentTargetId !== currentTargetId ||
    previousNavigation.reviewPauseChildId !== reviewPauseChildId ||
    previousNavigation.runtimeStatus !== runtimeStatus
  ) {
    setPreviousNavigation({
      store,
      attemptKey,
      currentTargetId,
      reviewPauseChildId,
      runtimeStatus,
    });
    if (runtimeStatus !== "in_progress" && reviewPauseChildId !== null) {
      setReviewPauseChildId(null);
    }
    if (
      reviewPauseChildId === null &&
      (previousNavigation.currentTargetId !== currentTargetId ||
        previousNavigation.reviewPauseChildId !== null)
    ) {
      setRuntimeActiveChildId(currentTargetId);
    }
  }
  const canRequestFullReview =
    runtimeStatus === "completed" && !expiryUnconfirmed && settings.reviewDetail === "full_review";
  const canShowCompletedReview =
    runtimeStatus === "completed" &&
    !expiryUnconfirmed &&
    settings.reviewDetail === "full_review" &&
    Boolean(quiz?.answerReviewAuthorized);
  const localRuntimeTargetId =
    reviewPauseChildId ??
    (settings.reviewTiming === "after_quiz" || canShowCompletedReview
      ? runtimeActiveChildId
      : null);
  const runtimeActiveChildKey = runtimeQuizActiveChildKey({
    canShowCompletedReview,
    childKeys,
    currentTargetId: quiz?.currentTargetId ?? null,
    localTargetId: localRuntimeTargetId,
    status: runtimeStatus,
  });
  const activeChildKey = runtimeActiveChildKey;
  const activeChildIndex = activeChildKey ? childKeys.indexOf(activeChildKey) : -1;

  const learnerControls = deriveQuizLearnerViewModel({
    activeChildIndex,
    activeChildKey,
    attemptsPerQuestion: settings.attemptsPerQuestion,
    childCount,
    childKeys,
    problems,
    quizSubmittedTargetIds: quiz?.submittedTargetIds ?? [],
    retryResponseFingerprintByChildId,
    reviewPauseChildId,
    reviewTiming: settings.reviewTiming,
    allowBacktracking: settings.allowBacktracking,
    runtimeStatus,
  });
  const timerExpiresAt =
    typeof quiz?.expiresAt === "string" ? Date.parse(quiz.expiresAt) : Number.NaN;
  const timerActive =
    settings.timer.enabled && runtimeStatus === "in_progress" && Number.isFinite(timerExpiresAt);
  const readTimerRemainingSeconds = useCallback(
    () => (timerActive ? Math.max(0, Math.ceil((timerExpiresAt - Date.now()) / 1000)) : null),
    [timerActive, timerExpiresAt],
  );
  const subscribeToTimer = useCallback(
    (onTick: () => void) => {
      if (!timerActive) return () => {};
      const interval = window.setInterval(onTick, 250);
      return () => window.clearInterval(interval);
    },
    [timerActive],
  );
  const timerRemainingSeconds = useSyncExternalStore(
    subscribeToTimer,
    readTimerRemainingSeconds,
    () => null,
  );

  const mountedAttempt = useRef<{ store: typeof store; key: string | null } | null>(null);
  useLayoutEffect(() => {
    mountedAttempt.current = { store, key: attemptKey };
    return () => {
      mountedAttempt.current = null;
    };
  }, [attemptKey, store]);

  const deadlineReached = timerRemainingSeconds === 0;
  const canRetryExpiry =
    expiryUnconfirmed && request.status === "error" && !request.answerDeliveryUnconfirmed;

  const deadlineAttemptKey =
    deadlineReached && !pendingOperation && !expiryUnconfirmed ? attemptKey : null;
  const [deadlineOverlay, setDeadlineOverlay] = useState<{
    store: typeof store;
    attemptKey: typeof attemptKey;
    phase: "waiting" | "visible" | "dismissed";
  }>({ store, attemptKey, phase: "waiting" });
  // Latch the deadline before expiry can publish terminal state and stop the clock.
  if (deadlineOverlay.store !== store || deadlineOverlay.attemptKey !== attemptKey) {
    setDeadlineOverlay({ store, attemptKey, phase: deadlineAttemptKey ? "visible" : "waiting" });
  } else if (deadlineOverlay.phase === "waiting" && deadlineAttemptKey) {
    setDeadlineOverlay({ store, attemptKey, phase: "visible" });
  }
  const timesUp = deadlineOverlay.phase === "visible";

  useEffect(() => {
    if (deadlineAttemptKey && !answerUnconfirmed) void quizFacade.actions.expire();
  }, [answerUnconfirmed, deadlineAttemptKey, quizFacade.actions]);

  useEffect(() => {
    if (deadlineOverlay.phase !== "visible") return;
    const handle = window.setTimeout(() => {
      setDeadlineOverlay((current) =>
        current === deadlineOverlay ? { ...current, phase: "dismissed" } : current,
      );
    }, 1400);
    return () => window.clearTimeout(handle);
  }, [deadlineOverlay]);

  useEffect(() => {
    if (!canRequestFullReview || quiz?.answerReviewAuthorized || !quiz?.attemptId) {
      return;
    }
    void quizFacade.actions.revealAnswers();
  }, [canRequestFullReview, quiz?.answerReviewAuthorized, quiz?.attemptId, quizFacade.actions]);

  function applyQuestionOutcome(
    submittedChildKey: string,
    result: ReturnType<typeof quizFacade.actions.submitQuestion>,
  ) {
    const submittedProblem = problemForQuizTarget(problems, submittedChildKey);
    const groupId = quizFacade.groupId;
    void result.then((nextQuiz) => {
      // A store subscriber can replace the attempt before React commits that change.
      if (
        !nextQuiz ||
        !groupId ||
        mountedAttempt.current?.store !== store ||
        mountedAttempt.current.key !== attemptKey ||
        store?.getState().durable.quizzes[groupId]?.attemptId !== nextQuiz.attemptId
      ) {
        return;
      }
      const retryable = isRetryableQuizSubmission({
        attempt: nextQuiz,
        attemptsPerQuestion: settings.attemptsPerQuestion,
        problem: submittedProblem,
        targetId: submittedChildKey,
      });
      if (
        nextQuiz.status !== "in_progress" ||
        settings.reviewTiming !== "after_each_answer" ||
        retryable
      ) {
        if (
          nextQuiz.status === "in_progress" &&
          settings.reviewTiming === "after_each_answer" &&
          retryable &&
          submittedProblem
        ) {
          setRetryResponseFingerprintByChildId((current) => ({
            ...current,
            [submittedChildKey]: responseFingerprint(submittedProblem.problem?.response),
          }));
        }
        return;
      }
      setRetryResponseFingerprintByChildId((current) => {
        if (!(submittedChildKey in current)) return current;
        const next = { ...current };
        delete next[submittedChildKey];
        return next;
      });
      setReviewPauseChildId(submittedChildKey);
      setRuntimeActiveChildId(submittedChildKey);
    });
  }

  return {
    actions: {
      finish: () => {
        if (!timerActive || Date.now() < timerExpiresAt) void quizFacade.actions.finish();
      },
      retryExpiry: () => {
        if (!canRetryExpiry || !attemptId || mountedAttempt.current?.key !== attemptKey) return;
        void quizFacade.actions.expire({ attemptId, requestId: request.requestId });
      },
      continueReview: () => {
        const portTargetId =
          quiz?.currentTargetId && childKeys.includes(quiz.currentTargetId)
            ? quiz.currentTargetId
            : null;
        const fallbackTargetId = childKeys[activeChildIndex + 1] ?? null;
        setReviewPauseChildId(null);
        setRuntimeActiveChildId(portTargetId ?? fallbackTargetId);
      },
      navigateRuntime: (index: number) => setRuntimeActiveChildId(childKeys[index] ?? null),
      start: () => void quizFacade.actions.start(),
      submitCurrent: () => {
        if (!activeChildKey || (timerActive && Date.now() >= timerExpiresAt)) return;
        if (answerUnconfirmed || pendingOperation === "quiz-read-attempt") return;
        applyQuestionOutcome(activeChildKey, quizFacade.actions.submitQuestion(activeChildKey));
      },
      checkSubmission: () => {
        if (!answerUnconfirmed || !quizFacade.canReadAttempt || !activeChildKey) return;
        applyQuestionOutcome(activeChildKey, quizFacade.actions.readAttempt());
      },
    },
    activeChildIndex,
    activeChildKey,
    canRetryExpiry,
    canCheckSubmission: Boolean(answerUnconfirmed && quizFacade.canReadAttempt),
    canReadAttempt: quizFacade.canReadAttempt,
    isEndingAttempt:
      deadlineReached ||
      expiryUnconfirmed ||
      Boolean(answerUnconfirmed) ||
      pendingOperation === "quiz-read-attempt",
    canReviewAnswers: canShowCompletedReview,
    canStart: quizFacade.available && pendingOperation !== "quiz-start",
    canSubmitLocked: learnerControls.canSubmitAnswer && pendingOperation !== "quiz-submit-question",
    childCount,
    childKeys,
    childTypes: quizSummary.childTypes,
    groupId: quizFacade.groupId,
    isEmpty,
    learnerControls,
    quiz,
    quizViewId,
    quizFacadeStatus: quizFacade.status,
    request,
    pendingOperation,
    runtimeStatus,
    settings,
    timerActive,
    timerRemainingSeconds,
    timesUp,
    totalPoints: quizSummary.totalPoints,
  };
}
