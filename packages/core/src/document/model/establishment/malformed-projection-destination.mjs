import { documentCapabilityLookupsFromCapabilities } from "./document-capability-lookups";
import { checkLearnerProjectionReadiness } from "./learner-projection-readiness";

export function checkNullDestination(input) {
  return checkLearnerProjectionReadiness({ ...input, destination: null });
}

export function checkUnknownDestinationStatus(input) {
  return checkLearnerProjectionReadiness({ ...input, destination: { status: "bogus" } });
}

export function checkDestinationWithoutLookups(input) {
  return checkLearnerProjectionReadiness({
    ...input,
    destination: { status: "known", capabilities: {} },
  });
}

export function readNullDestinationCapabilities() {
  return documentCapabilityLookupsFromCapabilities(null);
}
