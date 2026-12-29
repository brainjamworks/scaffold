export function renameSectionWithMalformedIdentity(chain, malformedId) {
  chain.applyCourseStructureCommand({
    type: "course-section.rename",
    courseSectionId: malformedId,
    title: "Renamed",
  });
}
