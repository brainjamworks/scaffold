import type { LearnerPublicationStatus } from "@scaffold/core/ports";
import { isRecord } from "./bridge/protocol";

export function parseXBlockPublicationStatus(value: unknown): LearnerPublicationStatus {
  if (!isRecord(value)) {
    throw new Error("XBlock publication status must be an object");
  }
  const status = value;
  const publishedRevision = status["publishedArtifactRevision"];
  const publishedAt = status["publishedAt"];
  if (
    !isNonblankString(status["currentArtifactRevision"]) ||
    (publishedRevision !== null && !isNonblankString(publishedRevision)) ||
    (publishedAt !== null && !isPublicationTimestamp(publishedAt)) ||
    (publishedRevision === null) !== (publishedAt === null)
  ) {
    throw new Error("XBlock publication status is invalid");
  }
  return {
    currentArtifactRevision: status["currentArtifactRevision"],
    publishedArtifactRevision: publishedRevision,
    publishedAt,
  };
}

function isNonblankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

// Match the extended ISO date/time used by Python, including its microsecond
// precision and explicit offsets. Check the calendar before accepting the string.
const publicationTimestamp =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:[.,]\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:[.,]\d+)?)?)$/u;

function isPublicationTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value !== value.trim()) return false;
  const parts = publicationTimestamp.exec(value);
  if (!parts) return false;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && day <= (daysInMonth[month - 1] ?? 0);
}
