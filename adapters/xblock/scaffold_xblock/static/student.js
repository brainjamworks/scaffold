globalThis.ScaffoldStudentView = function ScaffoldStudentView(runtime, element, data) {
  var target;
  var launch = {};
  // Both native views share ownership of each unwrapped host element.
  var launches = (globalThis.scaffoldXBlockViewLaunches ??= new WeakMap());

  function isObsolete() {
    return target instanceof Element && (!target.isConnected || launches.get(target) !== launch);
  }

  (async function mountScaffoldView() {
    target = unwrapXBlockElement(element);
    if (target instanceof Element) launches.set(target, launch);
    runtime.element = element;
    if (!data || typeof data.outerUrl !== "string" || !data.outerUrl) {
      throw new Error("Scaffold student payload is missing outerUrl.");
    }
    var module = await import(data.outerUrl);
    if (isObsolete()) return;
    module.renderBlock(target, data, runtime, element);
  })().catch(function (error) {
    if (isObsolete()) return;
    console.error("Failed to load Scaffold student view:", error);
    renderScaffoldLoadError(
      target,
      "Failed to load Scaffold content. Please refresh the page. If the problem persists, contact your instructor.",
    );
  });
};

function unwrapXBlockElement(element) {
  if (element instanceof Element) return element;
  if (element && typeof element.get === "function") return element.get(0);
  if (element && element[0] instanceof Element) return element[0];
  return element;
}

function renderScaffoldLoadError(target, message) {
  if (!(target instanceof Element)) return;

  target.innerHTML =
    '<div class="alert alert-danger" role="alert">' +
    "<strong>Error:</strong> " +
    escapeScaffoldHtml(message) +
    "</div>";
}

function escapeScaffoldHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
