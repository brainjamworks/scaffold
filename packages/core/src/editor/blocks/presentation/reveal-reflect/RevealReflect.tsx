import { LightbulbIcon as Lightbulb } from "@phosphor-icons/react";
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";

import { parseRevealReflectData } from "./runtime-shared";
import "./RevealReflect.css";

export function RevealReflectAuthoringView(props: NodeViewProps) {
  const data = parseRevealReflectData(props.node.attrs["data"]);

  return (
    <section
      aria-label="Reveal and reflect"
      className="sc-course-reveal-reflect__surface"
      data-revealed="true"
    >
      <header contentEditable={false} className="sc-course-reveal-reflect__header">
        <div className="sc-course-reveal-reflect__title-group">
          <span aria-hidden="true" className="sc-course-reveal-reflect__icon">
            <Lightbulb size={16} weight="duotone" />
          </span>
          <span className="sc-course-reveal-reflect__title">Reveal &amp; Reflect</span>
        </div>
        <span className="sc-course-reveal-reflect__status">
          {data.requireReflectionBeforeReveal
            ? "Reflection required before reveal"
            : "Ungraded reflection"}
        </span>
      </header>
      <NodeViewContent className="sc-course-reveal-reflect__slots" />
    </section>
  );
}

export function RevealReflectRevealAuthoringView() {
  return (
    <NodeViewWrapper
      data-slot="reveal-reflect-reveal"
      className="sc-course-reveal-reflect__reveal-slot"
    >
      <div
        contentEditable={false}
        aria-hidden="true"
        className="sc-app-reveal-reflect__learner-preview"
      >
        <span className="sc-app-reveal-reflect__learner-preview-label">
          Learner reflection field
        </span>
        <span className="sc-app-reveal-reflect__learner-preview-hint">
          Learners write a private, ungraded reflection here and then reveal the model insight
          below.
        </span>
      </div>
      <div className="sc-course-reveal-reflect__insight sc-course-reveal-reflect__insight--authoring">
        <div contentEditable={false} className="sc-course-reveal-reflect__section-label">
          Model insight (hidden until learner reveals)
        </div>
        <div className="sc-course-reveal-reflect__insight-body sc-field-content">
          <NodeViewContent />
        </div>
      </div>
    </NodeViewWrapper>
  );
}
