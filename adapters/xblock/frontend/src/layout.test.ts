// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { AuthoringSaveResult, ScaffoldAuthoringEntryProps } from "@scaffold/core/authoring";
import type { ScaffoldApplication } from "@scaffold/core/extensions";
import { artifactSaveFailed, artifactSaveSucceeded } from "@scaffold/core/ports";

import { requirePresent } from "./test-support/require-present";
import { applyStudioLayoutCompat } from "./layout";
import { createScaffoldArtifact, ScaffoldArtifactSchema } from "@scaffold/core/format";
import type { ScaffoldXBlockInnerInitPayload } from "./types";
import { createXBlockArtifactPersistence } from "./inner/artifact-persistence-port";
import { XBlockStudioApp } from "./inner/XBlockStudioApp";
import type { XBlockInnerBridge } from "./inner/xblock-inner-bridge";

const studioMountMocks = vi.hoisted(() => ({
  applications: [] as ScaffoldApplication[],
  authoringEntryProps: [] as ScaffoldAuthoringEntryProps[],
  saveNow: vi.fn(async (): Promise<AuthoringSaveResult> => successfulAuthoringSaveResult()),
}));

const mountedRoots: Root[] = [];

vi.mock("@scaffold/core/extensions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@scaffold/core/extensions")>();

  return {
    ...actual,
    createScaffoldApplication: () => {
      const application = actual.createScaffoldApplication();
      studioMountMocks.applications.push(application);
      return application;
    },
  };
});

vi.mock("@scaffold/core/authoring", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@scaffold/core/authoring")>();

  return {
    ...actual,
    ScaffoldAuthoringEntry: (props: ScaffoldAuthoringEntryProps) => {
      studioMountMocks.authoringEntryProps.push(props);
      const slots = props.hostHeaderActions?.({
        preview: false,
        saveNow: studioMountMocks.saveNow,
        saveState: "idle",
        title: "Studio content",
      });
      return createElement(
        "section",
        { "data-testid": "authoring-entry-actions" },
        slots?.beforePublish,
        createElement("button", { type: "button" }, "Core Publish"),
        slots?.afterPublish,
      );
    },
  };
});

afterEach(() => {
  for (const root of mountedRoots.splice(0)) {
    root.unmount();
  }
  document.body.innerHTML = "";
  studioMountMocks.authoringEntryProps.length = 0;
  vi.restoreAllMocks();
});

beforeEach(() => {
  studioMountMocks.saveNow.mockReset().mockResolvedValue(successfulAuthoringSaveResult());
});

function renderModal({
  fullscreenButton = false,
  alreadyFullscreen = false,
}: {
  fullscreenButton?: boolean;
  alreadyFullscreen?: boolean;
} = {}): HTMLElement {
  document.body.innerHTML = `
    <div class="modal-type-scaffold modal-window modal-editor${alreadyFullscreen ? " modal-fullscreen" : ""}">
      <div class="modal-content">
        ${fullscreenButton ? '<button type="button" class="fullscreen-button">Fullscreen</button>' : ""}
        <div class="xblock-studio_view">
          <div class="scaffold-xblock scaffold-studio"></div>
        </div>
      </div>
    </div>
  `;

  const mount = document.querySelector<HTMLElement>(".scaffold-xblock");
  if (!mount) throw new Error("Missing test mount.");
  return mount;
}

describe("applyStudioLayoutCompat", () => {
  it("applies the scoped fullscreen fallback when released Teak has no native button", () => {
    const mount = renderModal();

    applyStudioLayoutCompat(mount);

    const modal = document.querySelector<HTMLElement>(".modal-type-scaffold");
    expect(modal?.classList.contains("sc-xblock-host-modal")).toBe(true);
    expect(modal?.classList.contains("sc-xblock-host-modal-fallback")).toBe(true);
  });

  it("uses native Open edX fullscreen when the button is available", () => {
    const mount = renderModal({ fullscreenButton: true });
    const button = document.querySelector<HTMLButtonElement>(".fullscreen-button");
    const clickSpy = vi.spyOn(requirePresent(button), "click");
    button?.addEventListener("click", () => {
      button.closest(".modal-type-scaffold")?.classList.add("modal-fullscreen");
    });

    applyStudioLayoutCompat(mount);

    const modal = document.querySelector<HTMLElement>(".modal-type-scaffold");
    expect(clickSpy).toHaveBeenCalledOnce();
    expect(modal?.classList.contains("sc-xblock-host-modal")).toBe(true);
    expect(modal?.classList.contains("modal-fullscreen")).toBe(true);
    expect(modal?.classList.contains("sc-xblock-host-modal-fallback")).toBe(false);
  });

  it("does not apply the fallback when the modal is already fullscreen", () => {
    const mount = renderModal({
      fullscreenButton: true,
      alreadyFullscreen: true,
    });
    const button = document.querySelector<HTMLButtonElement>(".fullscreen-button");
    const clickSpy = vi.spyOn(requirePresent(button), "click");

    applyStudioLayoutCompat(mount);

    const modal = document.querySelector<HTMLElement>(".modal-type-scaffold");
    expect(clickSpy).not.toHaveBeenCalled();
    expect(modal?.classList.contains("sc-xblock-host-modal")).toBe(true);
    expect(modal?.classList.contains("sc-xblock-host-modal-fallback")).toBe(false);
  });

  it("does nothing outside an Open edX Studio modal", () => {
    const mount = document.createElement("div");
    document.body.append(mount);

    expect(() => applyStudioLayoutCompat(mount)).not.toThrow();
    expect(document.querySelector(".sc-xblock-host-modal")).toBeNull();
  });
});

describe("XBlockStudioApp mounted configuration", () => {
  it("mounts the exact module-stable complete Core application", () => {
    const data = { ...createStudioData(), uiLocale: "de" };
    const bridge = createBridgeStub();

    renderToStaticMarkup(createElement(XBlockStudioApp, { data, bridge }));
    renderToStaticMarkup(createElement(XBlockStudioApp, { data, bridge }));

    expect(studioMountMocks.applications).toHaveLength(1);
    expect(studioMountMocks.authoringEntryProps).toHaveLength(2);
    expect(studioMountMocks.authoringEntryProps[0]?.application).toBe(
      studioMountMocks.applications[0],
    );
    expect(studioMountMocks.authoringEntryProps[1]?.application).toBe(
      studioMountMocks.applications[0],
    );
    const props = studioMountMocks.authoringEntryProps[0];
    expect(props?.uiLocale).toBe("de");
    expect(props).not.toHaveProperty("headerActions");
    const slots = props?.hostHeaderActions?.({
      preview: false,
      saveNow: studioMountMocks.saveNow,
      saveState: "idle",
      title: "Studio content",
    });
    const actionsMarkup = renderToStaticMarkup(
      createElement("div", null, slots?.beforePublish, "Core Publish", slots?.afterPublish),
    );
    expect(actionsMarkup).toContain(">Save</button>");
    expect(actionsMarkup).toContain("Core Publish");
    expect(actionsMarkup).toContain(">Done</button>");
  });

  it("orders one manual save lifecycle and rejects an overlapping Done operation", async () => {
    const events: string[] = [];
    const saveResult = createDeferred<AuthoringSaveResult>();
    studioMountMocks.saveNow.mockImplementation(() => {
      events.push("saveNow");
      return saveResult.promise;
    });
    const bridge = createBridgeStub((type) => {
      events.push(type);
      return Promise.resolve();
    });
    const host = renderStudioApp(createStudioData(), bridge);

    clickButton(host, "Save");
    await waitForCondition(() => studioMountMocks.saveNow.mock.calls.length === 1);
    clickButton(host, "Done");

    expect(events).toEqual(["host.notifySaveStart", "saveNow"]);

    saveResult.resolve(successfulAuthoringSaveResult());
    await waitForCondition(() => events.includes("host.notifySaveEnd"));
    expect(events).toEqual(["host.notifySaveStart", "saveNow", "host.notifySaveEnd"]);
    expect(events).not.toContain("host.done");
  });

  it("sends Done only after its own successful start-save-end lifecycle", async () => {
    const events: string[] = [];
    studioMountMocks.saveNow.mockImplementation(async () => {
      events.push("saveNow");
      return successfulAuthoringSaveResult();
    });
    const bridge = createBridgeStub((type) => {
      events.push(type);
      return Promise.resolve();
    });
    const host = renderStudioApp(createStudioData(), bridge);

    clickButton(host, "Done");
    await waitForCondition(() => events.includes("host.done"));

    expect(events).toEqual(["host.notifySaveStart", "saveNow", "host.notifySaveEnd", "host.done"]);
  });

  it("ends host Save without closing Studio on a typed refusal", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    const result: AuthoringSaveResult = artifactSaveFailed({
      reason: "forbidden",
      artifactId: "xblock-studio-artifact",
      cause: new Error("authoring permission required"),
    })
      .map(() => ({ localRevision: 1, artifactRevision: "revision-2" }))
      .mapError((failure) => ({ reason: "persistence-failed", requestedRevision: 1, failure }));
    studioMountMocks.saveNow.mockResolvedValueOnce(result);
    const bridge = createBridgeStub();

    clickButton(renderStudioApp(createStudioData(), bridge), "Done");
    await vi.waitFor(() => expect(bridge.request).toHaveBeenCalledWith("host.notifySaveEnd", {}));
    expect(bridge.request).toHaveBeenCalledTimes(2);
    expect(report).not.toHaveBeenCalled();
  });

  it.each([{}, { success: "true" }, { success: 1 }])(
    "ends Save and keeps Done open when the handler returns %j without boolean success",
    async (fields) => {
      const report = vi.spyOn(console, "error").mockImplementation(() => {});
      const data = createStudioData();
      const draft = requirePresent(data.artifact);
      const artifact = { ...draft, content: requirePresent(draft.content) };
      const bridge = createBridgeStub(async (type) =>
        type === "persistence.saveArtifact" ? { artifactRevision: "revision-2", ...fields } : {},
      );
      studioMountMocks.saveNow.mockImplementation(async () =>
        (await createXBlockArtifactPersistence(bridge).saveArtifact({ artifact }))
          .map(({ artifactRevision }) => ({ localRevision: 1, artifactRevision }))
          .mapError((failure) => ({ reason: "persistence-failed", requestedRevision: 1, failure })),
      );

      clickButton(renderStudioApp(data, bridge), "Done");
      await vi.waitFor(() =>
        expect(report).toHaveBeenCalledExactlyOnceWith(
          "Scaffold Studio action failed",
          expect.any(Error),
        ),
      );
      expect(bridge.request.mock.calls).toEqual([
        ["host.notifySaveStart", { message: "Saving Scaffold content" }],
        ["persistence.saveArtifact", { artifact }],
        ["host.notifySaveEnd", {}],
      ]);
    },
  );

  it("reports the original Save defect after ending host Save and keeps Done open", async () => {
    const defect = new Error("Save invariant failed");
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    const events: string[] = [];
    studioMountMocks.saveNow.mockImplementation(async () => {
      events.push("saveNow");
      throw defect;
    });
    const bridge = createBridgeStub(async (type) => {
      events.push(type);
    });

    clickButton(renderStudioApp(createStudioData(), bridge), "Done");
    await vi.waitFor(() =>
      expect(report).toHaveBeenCalledExactlyOnceWith("Scaffold Studio action failed", defect),
    );
    expect(events).toEqual(["host.notifySaveStart", "saveNow", "host.notifySaveEnd"]);
  });

  it("retains both causes when Save and the host end notification reject", async () => {
    const defect = new Error("Save invariant failed");
    const endDefect = new Error("Host Save UI unavailable");
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    studioMountMocks.saveNow.mockRejectedValueOnce(defect);
    const bridge = createBridgeStub(async (type) => {
      if (type === "host.notifySaveEnd") throw endDefect;
    });

    clickButton(renderStudioApp(createStudioData(), bridge), "Done");
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    const reported = report.mock.calls[0]?.[1];
    expect(reported).toBeInstanceOf(AggregateError);
    if (!(reported instanceof AggregateError)) throw new Error("Expected both Studio failures");
    expect(reported.errors).toEqual([defect, endDefect]);
    expect(bridge.request).toHaveBeenCalledTimes(2);
  });

  it("releases the manual-operation guard when a lifecycle request rejects", async () => {
    const defect = new Error("host unavailable");
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    const bridge = createBridgeStub();
    bridge.request.mockRejectedValueOnce(defect);
    const host = renderStudioApp(createStudioData(), bridge);

    clickButton(host, "Save");
    await vi.waitFor(() =>
      expect(report).toHaveBeenCalledExactlyOnceWith("Scaffold Studio action failed", defect),
    );
    expect(bridge.request.mock.calls).toEqual([
      ["host.notifySaveStart", { message: "Saving Scaffold content" }],
    ]);
    expect(studioMountMocks.saveNow).not.toHaveBeenCalled();

    clickButton(host, "Save");
    await vi.waitFor(() => expect(bridge.request).toHaveBeenCalledWith("host.notifySaveEnd", {}));

    expect(studioMountMocks.saveNow).toHaveBeenCalledTimes(1);
    expect(bridge.request.mock.calls).toEqual([
      ["host.notifySaveStart", { message: "Saving Scaffold content" }],
      ["host.notifySaveStart", { message: "Saving Scaffold content" }],
      ["host.notifySaveEnd", {}],
    ]);
  });
});

function createStudioData(): ScaffoldXBlockInnerInitPayload {
  return {
    view: "studio",
    artifactAccess: {
      status: "supported",
      artifact: {
        id: "xblock-studio-artifact",
        title: "Studio content",
        mode: "page",
      },
    },
    artifact: ScaffoldArtifactSchema.parse(
      createScaffoldArtifact({
        id: "xblock-studio-artifact",
        title: "Studio content",
        mode: "page",
        surfaceId: "surfac_00001",
      }),
    ),
    initialLearnerState: {},
    learnerPublication: {
      status: "invalid",
      issues: [{ code: "studio", message: "Not a learner view.", path: [] }],
    },
    publicationStatus: {
      currentArtifactRevision: "revision-2",
      publishedArtifactRevision: "revision-1",
      publishedAt: "2026-08-09T10:00:00Z",
    },
  };
}

function renderStudioApp(data: ScaffoldXBlockInnerInitPayload, bridge: XBlockInnerBridge) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mountedRoots.push(root);
  flushSync(() => root.render(createElement(XBlockStudioApp, { data, bridge })));
  return host;
}

function clickButton(host: HTMLElement, name: string): void {
  const button = Array.from(host.querySelectorAll("button")).find(
    (candidate) => candidate.textContent === name,
  );
  if (!button) throw new Error(`Missing ${name} button`);
  button.click();
}

function createBridgeStub(
  requestImplementation: (type: string) => Promise<unknown> = () => Promise.resolve(),
) {
  const request = vi.fn(requestImplementation);
  return {
    destroy: vi.fn(),
    request,
    sendReady: vi.fn(),
    reportHeight: vi.fn(),
    requestHostScroll: vi.fn(),
    reportDirty: vi.fn(),
    reportFatalError: vi.fn(),
  } satisfies XBlockInnerBridge;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

async function waitForCondition(condition: () => boolean): Promise<void> {
  const deadline = performance.now() + 2_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error("Timed out waiting for Studio actions");
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }
}

function successfulAuthoringSaveResult(): AuthoringSaveResult {
  const value = { localRevision: 1, artifactRevision: "revision-2" };
  return artifactSaveSucceeded(value)
    .map(() => value)
    .mapError((failure) => ({ reason: "persistence-failed", requestedRevision: 1, failure }));
}
