export function recordMalformedLearningEvent(session, input) {
  session.record(input);
}

export function reportMalformedBlockEvent(reporter, input) {
  return reporter.report(input);
}
