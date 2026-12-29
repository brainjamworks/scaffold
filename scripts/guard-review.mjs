// Hosting metadata only. Keep this module independent of the candidate toolchain.
export function exactApproval({ pull, reviews, commits }, candidate, base) {
  if (
    !candidate ||
    !base ||
    pull?.head?.sha !== candidate ||
    pull?.base?.sha !== base ||
    pull.state !== "open" ||
    !pull.user?.id ||
    !Array.isArray(reviews) ||
    !Array.isArray(commits) ||
    commits.length !== pull.commits ||
    commits.at(-1)?.sha !== candidate
  )
    return false;
  const authors = new Set([pull.user.id, ...commits.map(({ author }) => author?.id)]);
  if ([...authors].some((id) => !Number.isSafeInteger(id))) return false;
  const latest = new Map();
  for (const review of reviews) {
    if (["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)) {
      latest.set(review.user?.id, review);
    }
  }
  return [...latest.values()].some(
    (review) =>
      review.user?.id &&
      !authors.has(review.user.id) &&
      review.user.type === "User" &&
      ["OWNER", "MEMBER", "COLLABORATOR"].includes(review.author_association) &&
      review.state === "APPROVED" &&
      review.commit_id === candidate,
  );
}
