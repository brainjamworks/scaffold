import type {
  CanonicalizeAuthoringDocumentInput,
  DocumentCapabilityLookups,
} from "./document-capability-lookups";
import type { LearnerProjectionReadinessResult } from "./document-establishment";

export function checkNullDestination(
  input: CanonicalizeAuthoringDocumentInput,
): LearnerProjectionReadinessResult;

export function checkUnknownDestinationStatus(
  input: CanonicalizeAuthoringDocumentInput,
): LearnerProjectionReadinessResult;

export function checkDestinationWithoutLookups(
  input: CanonicalizeAuthoringDocumentInput,
): LearnerProjectionReadinessResult;

export function readNullDestinationCapabilities(): DocumentCapabilityLookups;
