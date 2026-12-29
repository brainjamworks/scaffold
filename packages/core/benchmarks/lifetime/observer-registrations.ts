// Count explicit registrations since installation. An abandoned observer does
// not silently reduce this ledger when it becomes collectible.
export function trackObserverRegistrations() {
  const counts = { mutation: 0, resize: 0, intersection: 0 };
  const restore: (() => void)[] = [];

  function track(
    kind: keyof typeof counts,
    prototype: MutationObserver | ResizeObserver | IntersectionObserver,
  ) {
    const targets = new WeakMap<object, { seen: WeakSet<Node>; count: number }>();
    // oxlint-disable-next-line typescript/unbound-method -- Forward the original methods with the actual observer receiver.
    const { observe, disconnect } = prototype;
    prototype.observe = function (this: object, target: Element, options?: object) {
      Reflect.apply(observe, this, [target, options]);
      let entry = targets.get(this);
      if (!entry) {
        entry = { seen: new WeakSet(), count: 0 };
        targets.set(this, entry);
      }
      if (!entry.seen.has(target)) {
        entry.seen.add(target);
        entry.count++;
        counts[kind]++;
      }
    };
    prototype.disconnect = function (this: object) {
      Reflect.apply(disconnect, this, []);
      const entry = targets.get(this);
      if (entry) counts[kind] -= entry.count;
      targets.delete(this);
    };
    restore.push(() => {
      prototype.observe = observe;
      prototype.disconnect = disconnect;
    });

    if ("unobserve" in prototype) {
      // oxlint-disable-next-line typescript/unbound-method -- Forward the original method with the actual observer receiver.
      const { unobserve } = prototype;
      prototype.unobserve = function (this: object, target: Element) {
        Reflect.apply(unobserve, this, [target]);
        const entry = targets.get(this);
        if (entry?.seen.delete(target)) {
          entry.count--;
          counts[kind]--;
        }
      };
      restore.push(() => {
        prototype.unobserve = unobserve;
      });
    }
  }

  track("mutation", MutationObserver.prototype);
  track("resize", ResizeObserver.prototype);
  track("intersection", IntersectionObserver.prototype);
  return { snapshot: () => ({ ...counts }), restore: () => restore.forEach((undo) => undo()) };
}
