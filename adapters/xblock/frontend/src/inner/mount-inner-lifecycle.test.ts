// @vitest-environment jsdom

import { requirePresent } from "../test-support/require-present";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ScaffoldApplication } from "@scaffold/core/extensions";
import type { ScaffoldLearnerPublication } from "@scaffold/core/ports";
import type { ScaffoldLearnerAppProps } from "@scaffold/core/runtime";

import {
  installWheelScrollForwarding,
  mountXBlockInner,
  readDocumentHeight,
} from "./mount-inner-lifecycle";
import { createScaffoldArtifact, ScaffoldArtifactSchema } from "@scaffold/core/format";
import type { ScaffoldXBlockInnerInitPayload } from "../types";
import { XBlockStudentApp } from "./XBlockStudentApp";
import type { XBlockInnerBridge } from "./xblock-inner-bridge";
import { createXBlockBridgeLifecycleMessage } from "../bridge/protocol";

const studentMountMocks = vi.hoisted(() => ({
  applications: [] as ScaffoldApplication[],
  learnerAppProps: [] as ScaffoldLearnerAppProps[],
}));

vi.mock("@scaffold/core/extensions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@scaffold/core/extensions")>();

  return {
    ...actual,
    createScaffoldApplication: () => {
      const application = actual.createScaffoldApplication();
      studentMountMocks.applications.push(application);
      return application;
    },
  };
});

vi.mock("@scaffold/core/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@scaffold/core/runtime")>();

  return {
    ...actual,
    ScaffoldLearnerApp: (props: ScaffoldLearnerAppProps) => {
      studentMountMocks.learnerAppProps.push(props);
      return null;
    },
  };
});

describe("XBlockStudentApp mounted configuration", () => {
  beforeEach(() => {
    studentMountMocks.applications.length = 0;
    studentMountMocks.learnerAppProps.length = 0;
  });

  it("mounts the exact module-stable application runtime composition", () => {
    const data = {
      view: "student" as const,
      uiLocale: "fr-CA",
      artifactAccess: {
        status: "supported" as const,
        artifact: {
          id: "xblock-student-artifact",
          title: "Student content",
          mode: "page" as const,
        },
      },
      artifact: ScaffoldArtifactSchema.parse(
        createScaffoldArtifact({
          id: "xblock-student-artifact",
          title: "Student content",
          mode: "page",
          surfaceId: "surfac_00002",
        }),
      ),
      initialLearnerState: {},
      learnerPublication: {
        status: "supported",
        learnerContent: requirePresent(
          ScaffoldArtifactSchema.parse(
            createScaffoldArtifact({ id: "usage-v1", title: "Scaffold", mode: "page" }),
          ).content,
        ),
      },
    } satisfies ScaffoldXBlockInnerInitPayload;
    const bridge = createBridgeStub();

    renderToStaticMarkup(createElement(XBlockStudentApp, { data, bridge }));
    renderToStaticMarkup(createElement(XBlockStudentApp, { data, bridge }));

    expect(studentMountMocks.applications).toHaveLength(0);
    expect(studentMountMocks.learnerAppProps).toHaveLength(2);
    expect(studentMountMocks.learnerAppProps[0]?.uiLocale).toBe("fr-CA");
    expect(studentMountMocks.learnerAppProps[1]?.composition).toBe(
      studentMountMocks.learnerAppProps[0]?.composition,
    );
    expect(studentMountMocks.learnerAppProps[0]?.bootstrap.publication).toBe(
      data.learnerPublication,
    );
    expect("productAccess" in (studentMountMocks.learnerAppProps[0] ?? {})).toBe(false);
  });

  it.each([
    {
      status: "unavailable-content",
      unavailableContent: [
        {
          kind: "block",
          capabilityId: "host_private_block",
          stableId: "hostblock001",
          path: ["content", 0],
        },
      ],
    },
    {
      status: "invalid",
      issues: [{ code: "invalid_document", message: "Invalid document.", path: [] }],
    },
    {
      status: "unsupported-core-format",
      documentVersion: 7,
      supportedVersion: 6,
      message: "Scaffold document format v7 is newer than this runtime supports.",
    },
    {
      status: "unsupported-core-format",
      documentVersion: 5,
      supportedVersion: 6,
      message: "Scaffold document format v5 is older than this runtime supports.",
    },
  ] satisfies ScaffoldLearnerPublication[])(
    "passes the $status learner refusal through without authoring bootstrap",
    (learnerPublication) => {
      const data = {
        view: "student" as const,
        artifactAccess: {
          status: "supported" as const,
          artifact: { id: "usage-v1", title: "Scaffold", mode: "page" as const },
        },
        artifact: ScaffoldArtifactSchema.parse(
          createScaffoldArtifact({ id: "usage-v1", title: "Scaffold", mode: "page" }),
        ),
        initialLearnerState: {},
        learnerPublication,
      } satisfies ScaffoldXBlockInnerInitPayload;

      renderToStaticMarkup(createElement(XBlockStudentApp, { data, bridge: createBridgeStub() }));

      expect(studentMountMocks.applications).toHaveLength(0);
      expect(studentMountMocks.learnerAppProps).toHaveLength(1);
      expect(studentMountMocks.learnerAppProps[0]?.bootstrap.publication).toBe(learnerPublication);
    },
  );
});

describe("mountXBlockInner artifact refusal", () => {
  it("renders the invalid document refusal without invoking the application mount", () => {
    document.body.innerHTML = '<div id="scaffold-xblock-inner-root"></div>';
    window.history.replaceState(
      {},
      "",
      "?sessionId=session-1&parentOrigin=https%3A%2F%2Fstudio.example",
    );
    const mount = vi.fn();
    const addDocumentListener = document.addEventListener.bind(document);
    const addEventListener = vi
      .spyOn(document, "addEventListener")
      .mockImplementation((type, listener, options) => {
        if (type !== "wheel") addDocumentListener(type, listener, options);
      });

    mountXBlockInner({ view: "studio", mount });
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "https://studio.example",
        source: window.parent,
        data: createXBlockBridgeLifecycleMessage({
          sessionId: "session-1",
          type: "outer.init",
          payload: {
            view: "studio",
            artifactAccess: {
              status: "invalid",
              artifact: { id: "usage-v1", title: "Scaffold", mode: "page" },
            },
            artifact: null,
            initialLearnerState: {},
            learnerPublication: {
              status: "invalid",
              issues: [
                {
                  code: "invalid_document",
                  message: "The Scaffold document is invalid.",
                  path: [],
                },
              ],
            },
          },
        }),
      }),
    );
    addEventListener.mockRestore();

    expect(mount).not.toHaveBeenCalled();
    expect(document.getElementById("scaffold-xblock-inner-root")?.textContent).toContain(
      "The Scaffold document is invalid.",
    );
  });

  it.each([
    {
      documentVersion: 5,
      supportedVersion: 6,
      expectedCopy:
        "This course uses an older version of Scaffold that this runtime does not support.",
    },
    {
      documentVersion: 7,
      supportedVersion: 6,
      expectedCopy: "This course was created by a newer version of Scaffold.",
    },
  ])(
    "renders an accurate refusal for unsupported format v$documentVersion without invoking mount",
    ({ documentVersion, supportedVersion, expectedCopy }) => {
      document.body.innerHTML = '<div id="scaffold-xblock-inner-root"></div>';
      window.history.replaceState(
        {},
        "",
        "?sessionId=session-format&parentOrigin=https%3A%2F%2Fstudio.example",
      );
      const mount = vi.fn();
      const addDocumentListener = document.addEventListener.bind(document);
      const addEventListener = vi
        .spyOn(document, "addEventListener")
        .mockImplementation((type, listener, options) => {
          if (type !== "wheel") addDocumentListener(type, listener, options);
        });

      mountXBlockInner({ view: "studio", mount });
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://studio.example",
          source: window.parent,
          data: createXBlockBridgeLifecycleMessage({
            sessionId: "session-format",
            type: "outer.init",
            payload: {
              view: "studio",
              artifactAccess: {
                status: "unsupported-core-format",
                artifact: { id: "usage-v1", title: "Scaffold", mode: "page" },
                documentVersion,
                supportedVersion,
              },
              artifact: null,
              initialLearnerState: {},
              learnerPublication: {
                status: "unsupported-core-format",
                documentVersion,
                supportedVersion,
                message: expectedCopy,
              },
            },
          }),
        }),
      );
      addEventListener.mockRestore();

      expect(mount).not.toHaveBeenCalled();
      expect(document.getElementById("scaffold-xblock-inner-root")?.textContent).toContain(
        expectedCopy,
      );
    },
  );
});

describe("readDocumentHeight", () => {
  beforeEach(() => {
    setElementBox(document.documentElement, { scrollHeight: 900, offsetHeight: 880 });
    setElementBox(document.body, { scrollHeight: 860, offsetHeight: 840 });
  });

  it("uses a short rendered root instead of viewport-sized document boxes", () => {
    const root = document.createElement("div");
    document.body.append(root);
    setElementBox(root, { scrollHeight: 148, offsetHeight: 144, clientHeight: 140 });

    expect(readDocumentHeight(root)).toBe(148);
  });

  it("allows an empty rendered root to report zero", () => {
    const root = document.createElement("div");
    document.body.append(root);
    setElementBox(root, { scrollHeight: 0, offsetHeight: 0, clientHeight: 0 });

    expect(readDocumentHeight(root)).toBe(0);
  });

  it("reports the full height of a tall rendered root", () => {
    const root = document.createElement("div");
    document.body.append(root);
    setElementBox(root, { scrollHeight: 1077, offsetHeight: 1060, clientHeight: 1050 });

    expect(readDocumentHeight(root)).toBe(1077);
  });
});

describe("installWheelScrollForwarding", () => {
  it("forwards otherwise unconsumed vertical wheel movement", () => {
    const requestHostScroll = vi.fn();
    const cleanup = installWheelScrollForwarding(document, requestHostScroll);
    const target = document.createElement("div");
    document.body.append(target);
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 84 });

    target.dispatchEvent(event);

    expect(requestHostScroll).toHaveBeenCalledWith(84);
    expect(event.defaultPrevented).toBe(true);
    cleanup();
  });

  it("leaves movement with a nested region that can scroll in that direction", () => {
    const requestHostScroll = vi.fn();
    const cleanup = installWheelScrollForwarding(document, requestHostScroll);
    const region = scrollableRegion({ scrollTop: 40 });
    const target = document.createElement("div");
    region.append(target);
    document.body.append(region);
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 84 });

    target.dispatchEvent(event);

    expect(requestHostScroll).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    cleanup();
  });

  it("forwards movement after a nested region reaches its boundary", () => {
    const requestHostScroll = vi.fn();
    const cleanup = installWheelScrollForwarding(document, requestHostScroll);
    const region = scrollableRegion({ scrollTop: 200 });
    const target = document.createElement("div");
    region.append(target);
    document.body.append(region);
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 84 });

    target.dispatchEvent(event);

    expect(requestHostScroll).toHaveBeenCalledWith(84);
    expect(event.defaultPrevented).toBe(true);
    cleanup();
  });

  it("does not intercept browser zoom gestures", () => {
    const requestHostScroll = vi.fn();
    const cleanup = installWheelScrollForwarding(document, requestHostScroll);
    const event = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: 84,
    });

    document.body.dispatchEvent(event);

    expect(requestHostScroll).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    cleanup();
  });

  it("does not intercept horizontal wheel gestures", () => {
    const requestHostScroll = vi.fn();
    const cleanup = installWheelScrollForwarding(document, requestHostScroll);
    const event = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaX: 84,
      deltaY: 12,
    });

    document.body.dispatchEvent(event);

    expect(requestHostScroll).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    cleanup();
  });

  it("handles upward and downward direction boundaries on nested scrollable regions", () => {
    const requestHostScroll = vi.fn();
    const cleanup = installWheelScrollForwarding(document, requestHostScroll);
    const region = scrollableRegion({ scrollTop: 0 });
    const target = document.createElement("div");
    region.append(target);
    document.body.append(region);

    const upAtTop = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -64 });
    target.dispatchEvent(upAtTop);
    expect(requestHostScroll).toHaveBeenCalledWith(-64);
    expect(upAtTop.defaultPrevented).toBe(true);

    requestHostScroll.mockClear();
    const downAtTop = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 64 });
    target.dispatchEvent(downAtTop);
    expect(requestHostScroll).not.toHaveBeenCalled();
    expect(downAtTop.defaultPrevented).toBe(false);

    region.scrollTop = 200;
    const upAtBottom = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -64 });
    target.dispatchEvent(upAtBottom);
    expect(requestHostScroll).not.toHaveBeenCalled();
    expect(upAtBottom.defaultPrevented).toBe(false);

    cleanup();
    region.remove();
  });

  it("leaves scrolling with the inner document root while it can scroll and forwards at its boundaries", () => {
    const requestHostScroll = vi.fn();
    const cleanup = installWheelScrollForwarding(document, requestHostScroll);
    setElementBox(document.documentElement, { scrollHeight: 900, clientHeight: 400 });
    Object.defineProperty(document.documentElement, "scrollTop", {
      configurable: true,
      writable: true,
      value: 0,
    });
    const target = document.createElement("div");
    document.body.append(target);

    try {
      const downInDoc = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 80 });
      target.dispatchEvent(downInDoc);
      expect(requestHostScroll).not.toHaveBeenCalled();
      expect(downInDoc.defaultPrevented).toBe(false);

      const upAtDocTop = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -80 });
      target.dispatchEvent(upAtDocTop);
      expect(requestHostScroll).toHaveBeenCalledWith(-80);
      expect(upAtDocTop.defaultPrevented).toBe(true);

      requestHostScroll.mockClear();
      document.documentElement.scrollTop = 500;
      const downAtDocBottom = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        deltaY: 80,
      });
      target.dispatchEvent(downAtDocBottom);
      expect(requestHostScroll).toHaveBeenCalledWith(80);
      expect(downAtDocBottom.defaultPrevented).toBe(true);
    } finally {
      setElementBox(document.documentElement, { scrollHeight: 0, clientHeight: 0 });
      document.documentElement.scrollTop = 0;
      target.remove();
      cleanup();
    }
  });

  it("retains wheel events targeted at text nodes inside an overflowing region", () => {
    const requestHostScroll = vi.fn();
    const cleanup = installWheelScrollForwarding(document, requestHostScroll);
    const region = scrollableRegion({ scrollTop: 40 });
    const text = document.createTextNode("Inner scrollable text");
    region.append(text);
    document.body.append(region);

    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 64 });
    text.dispatchEvent(event);

    expect(requestHostScroll).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    cleanup();
    region.remove();
  });

  it("preserves meta, shift, alt modifier gestures and already-prevented events", () => {
    const requestHostScroll = vi.fn();
    const cleanup = installWheelScrollForwarding(document, requestHostScroll);

    for (const init of [
      { metaKey: true, deltaY: 60 },
      { shiftKey: true, deltaY: 60 },
      { altKey: true, deltaY: 60 },
      { deltaY: 0 },
    ]) {
      const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
      document.body.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }

    const prevented = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 60 });
    prevented.preventDefault();
    document.body.dispatchEvent(prevented);

    expect(requestHostScroll).not.toHaveBeenCalled();
    cleanup();
  });

  it("respects overscroll containment on overflowing authoring regions without trapping non-overflowing regions", () => {
    const requestHostScroll = vi.fn();
    const cleanup = installWheelScrollForwarding(document, requestHostScroll);

    const containedOverflowing = scrollableRegion({ scrollTop: 200 });
    containedOverflowing.style.overscrollBehaviorY = "contain";
    const panelTarget = document.createElement("div");
    containedOverflowing.append(panelTarget);
    document.body.append(containedOverflowing);

    const panelWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 80 });
    panelTarget.dispatchEvent(panelWheel);
    expect(requestHostScroll).not.toHaveBeenCalled();
    expect(panelWheel.defaultPrevented).toBe(false);

    const nonOverflowing = document.createElement("div");
    nonOverflowing.style.overflowY = "auto";
    nonOverflowing.style.overscrollBehaviorY = "contain";
    setElementBox(nonOverflowing, { scrollHeight: 160, clientHeight: 160 });
    const cardTarget = document.createElement("div");
    nonOverflowing.append(cardTarget);
    document.body.append(nonOverflowing);

    const cardWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 80 });
    cardTarget.dispatchEvent(cardWheel);
    expect(requestHostScroll).toHaveBeenCalledWith(80);
    expect(cardWheel.defaultPrevented).toBe(true);

    cleanup();
    containedOverflowing.remove();
    nonOverflowing.remove();
  });
});

function setElementBox(
  element: Element,
  dimensions: Partial<Record<"scrollHeight" | "offsetHeight" | "clientHeight", number>>,
): void {
  for (const [property, value] of Object.entries(dimensions)) {
    Object.defineProperty(element, property, {
      configurable: true,
      value,
    });
  }
}

function scrollableRegion({ scrollTop }: { scrollTop: number }): HTMLElement {
  const region = document.createElement("div");
  region.style.overflowY = "auto";
  setElementBox(region, { scrollHeight: 300, clientHeight: 100 });
  Object.defineProperty(region, "scrollTop", {
    configurable: true,
    writable: true,
    value: scrollTop,
  });
  return region;
}

function createBridgeStub(): XBlockInnerBridge {
  return {
    destroy: vi.fn(),
    request: vi.fn(),
    sendReady: vi.fn(),
    reportHeight: vi.fn(),
    requestHostScroll: vi.fn(),
    reportDirty: vi.fn(),
    reportFatalError: vi.fn(),
  };
}
