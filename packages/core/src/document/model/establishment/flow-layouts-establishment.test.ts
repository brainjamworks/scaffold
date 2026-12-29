import { getSchema, type JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vite-plus/test";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createEditorialLeadContent } from "@/editor/arrangements/layout/editorial-lead/editorial-lead-content";
import { createIllustratedExplanationContent } from "@/editor/arrangements/layout/illustrated-explanation/illustrated-explanation-content";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { checkRuntimeDocumentReadiness } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";

import { canonicalizeAuthoringDocument } from "./canonicalize-authoring-document";
import { establishAuthoringDocument } from "./establish-authoring-document";
import { checkLearnerProjectionReadiness } from "./learner-projection-readiness";

const authoringComposition = createCoreScaffoldAuthoringComposition();
const authoringSchema = getSchema(
  createCourseDocumentAuthoringExtensions({
    editable: true,
    composition: authoringComposition,
  }),
);
const runtimeComposition = createCoreScaffoldRuntimeComposition();
const authoringCapabilities = {
  blocks: authoringComposition.capabilities.blocks.registry,
  layouts: authoringComposition.capabilities.layouts.registry,
  surfaces: authoringComposition.capabilities.surfaces.registry,
};
const runtimeCapabilities = {
  blocks: runtimeComposition.capabilities.blocks.registry,
  layouts: runtimeComposition.capabilities.layouts.registry,
  surfaces: runtimeComposition.capabilities.surfaces.registry,
};

describe("Flow layout document establishment and save/reopen round-trip", () => {
  it("establishes, canonicalizes, reopens, and prepares learner readiness for editorial-lead and illustrated-explanation", () => {
    const lead = createEditorialLeadContent({
      tone: "accent",
      alignment: "start",
      appearance: "fade",
    });
    setFirstText(lead, "heading", "Why light bends across glass boundaries");
    setFirstText(
      lead,
      "paragraph",
      "Refraction emerges from changes in wave speed between optical media.",
    );

    const explanation = createIllustratedExplanationContent({
      mediaPosition: "end",
      proportion: "text-wide",
      surface: "tinted",
      appearance: "stagger",
    });
    setFirstText(explanation, "heading", "Tracking the incident and refracted ray");
    setFirstText(
      explanation,
      "paragraph",
      "As the wavefront enters glass, the slower side pivots toward the surface normal.",
    );

    const document = pageDocument([lead, explanation]);

    const established = establishAuthoringDocument({
      canonicalDocument: document,
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(established.status).toBe("supported");
    if (established.status !== "supported") return;

    const saved = canonicalizeAuthoringDocument({
      workingDocument: established.workingDocument,
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(saved.status).toBe("ready");
    if (saved.status !== "ready") return;

    const reopened = establishAuthoringDocument({
      canonicalDocument: saved.canonicalDocument,
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(reopened.status).toBe("supported");
    if (reopened.status !== "supported") return;
    expect(reopened.workingDocument).toEqual(established.workingDocument);
    expect(
      reopened.workingDocument.content?.[0]?.content?.[0]?.content?.[0]?.attrs?.["options"],
    ).toEqual({
      tone: "accent",
      alignment: "start",
      appearance: "fade",
    });
    expect(
      reopened.workingDocument.content?.[0]?.content?.[0]?.content?.[1]?.attrs?.["options"],
    ).toEqual({
      mediaPosition: "end",
      proportion: "text-wide",
      surface: "tinted",
      appearance: "stagger",
    });
    // Flow appearance settings stay completely out of slide timing / presentation tracks.
    expect(saved.canonicalDocument.content?.[0]?.attrs?.["presentation"]).toBeUndefined();

    const learnerReady = checkLearnerProjectionReadiness({
      workingDocument: reopened.workingDocument,
      capabilities: authoringCapabilities,
      authoringSchema,
      destination: {
        status: "known",
        capabilities: runtimeCapabilities,
      },
    });
    expect(learnerReady.status).toBe("supported");

    const runtimeReady = checkRuntimeDocumentReadiness(saved.canonicalDocument, runtimeComposition);
    expect(runtimeReady.status).toBe("supported");
  });

  it("accepts existing canonical Flow layouts that omit appearance and rejects malformed appearance values", () => {
    const legacyLead = createEditorialLeadContent(undefined);
    legacyLead.attrs = {
      ...legacyLead.attrs,
      options: { tone: "default", alignment: "start" },
    };
    const legacyExplanation = createIllustratedExplanationContent(undefined);
    legacyExplanation.attrs = {
      ...legacyExplanation.attrs,
      options: { mediaPosition: "end", proportion: "balanced", surface: "plain" },
    };

    const legacyEstablished = establishAuthoringDocument({
      canonicalDocument: pageDocument([legacyLead, legacyExplanation]),
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(legacyEstablished.status).toBe("supported");

    const badLeadAppearance = createEditorialLeadContent(undefined);
    badLeadAppearance.attrs = {
      ...badLeadAppearance.attrs,
      options: { tone: "default", alignment: "start", appearance: "bounce" },
    };
    const badLeadResult = establishAuthoringDocument({
      canonicalDocument: pageDocument([badLeadAppearance]),
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(badLeadResult.status).toBe("invalid");
    if (badLeadResult.status === "invalid") {
      expect(badLeadResult.issues[0]?.code).toBe("invalid_capability_attrs");
    }

    const badExplanationAppearance = createIllustratedExplanationContent(undefined);
    badExplanationAppearance.attrs = {
      ...badExplanationAppearance.attrs,
      options: {
        mediaPosition: "end",
        proportion: "balanced",
        surface: "plain",
        appearance: "slide-in",
      },
    };
    const badExplanationResult = establishAuthoringDocument({
      canonicalDocument: pageDocument([badExplanationAppearance]),
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(badExplanationResult.status).toBe("invalid");
    if (badExplanationResult.status === "invalid") {
      expect(badExplanationResult.issues[0]?.code).toBe("invalid_capability_attrs");
    }
  });

  it("rejects malformed editorial-lead and illustrated-explanation options with typed capability diagnostics", () => {
    const badLead = createEditorialLeadContent(undefined);
    badLead.attrs = { ...badLead.attrs, options: { tone: "neon", alignment: "start" } };

    const leadResult = establishAuthoringDocument({
      canonicalDocument: pageDocument([badLead]),
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(leadResult.status).toBe("invalid");
    if (leadResult.status === "invalid") {
      expect(leadResult.issues[0]?.code).toBe("invalid_capability_attrs");
    }

    const badExplanation = createIllustratedExplanationContent(undefined);
    badExplanation.attrs = {
      ...badExplanation.attrs,
      options: { mediaPosition: "floating", proportion: "balanced", surface: "plain" },
    };

    const explanationResult = establishAuthoringDocument({
      canonicalDocument: pageDocument([badExplanation]),
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(explanationResult.status).toBe("invalid");
    if (explanationResult.status === "invalid") {
      expect(explanationResult.issues[0]?.code).toBe("invalid_capability_attrs");
    }
  });

  it("keeps existing plain page-default documents unchanged", () => {
    const plainPage = createScaffoldDocumentContent({ mode: "page", surfaceId: "plainpage001" });
    const established = establishAuthoringDocument({
      canonicalDocument: plainPage,
      capabilities: authoringCapabilities,
      authoringSchema,
    });

    expect(established.status).toBe("supported");
    if (established.status !== "supported") return;
    expect(established.workingDocument.content?.[0]?.content?.[0]?.attrs?.["variant"]).toBe(
      "page-default",
    );
  });
});

function pageDocument(blocks: JSONContent[]): JSONContent {
  const document = createScaffoldDocumentContent({ mode: "page", surfaceId: "flowestab001" });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected Page surface.");
  surface.content = blocks;
  return document;
}

function setFirstText(root: JSONContent, type: string, text: string): void {
  const visit = (node: JSONContent): boolean => {
    if (node.type === type) {
      node.content = [{ type: "text", text }];
      return true;
    }
    for (const child of node.content ?? []) {
      if (visit(child)) return true;
    }
    return false;
  };
  if (!visit(root)) throw new Error(`Missing "${type}" node.`);
}
