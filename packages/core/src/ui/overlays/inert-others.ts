// Radix uses aria-hidden's hideOthers. Its inertOthers shares a counter with
// hideOthers, so overlapping calls can leave the first attribute behind.
// Keep Scaffold's inert ownership independent and scoped to the supplied root.
const claims = new WeakMap<Element, Map<string, { count: number; previous: string | null }>>();

function claimAttribute(element: Element, attribute: string): () => void {
  let attributes = claims.get(element);
  if (!attributes) {
    attributes = new Map();
    claims.set(element, attributes);
  }

  const claim = attributes.get(attribute) ?? {
    count: 0,
    previous: element.getAttribute(attribute),
  };
  if (claim.count === 0) {
    attributes.set(attribute, claim);
    if (attribute !== "inert" || claim.previous === null) {
      element.setAttribute(attribute, "true");
    }
  }
  claim.count += 1;

  return () => {
    claim.count -= 1;
    if (claim.count > 0) return;
    attributes.delete(attribute);
    if (claim.previous === null) {
      element.removeAttribute(attribute);
    } else {
      element.setAttribute(attribute, claim.previous);
    }
  };
}

export function inertOthers(
  targets: readonly Element[],
  root: Element,
  marker: string,
): () => void {
  const kept = new Set(targets.filter((target) => root.contains(target)));
  const paths = new Set<Element>();
  for (const target of kept) {
    for (
      let ancestor = target.parentElement;
      ancestor && ancestor !== root;
      ancestor = ancestor.parentElement
    ) {
      paths.add(ancestor);
    }
  }

  const releases: (() => void)[] = [];
  function isolate(parent: Element) {
    if (kept.has(parent)) return;
    for (const child of parent.children) {
      if (kept.has(child)) continue;
      if (paths.has(child)) {
        isolate(child);
      } else {
        releases.push(claimAttribute(child, "inert"), claimAttribute(child, marker));
      }
    }
  }
  isolate(root);

  return () => {
    for (const release of releases.splice(0)) release();
  };
}
