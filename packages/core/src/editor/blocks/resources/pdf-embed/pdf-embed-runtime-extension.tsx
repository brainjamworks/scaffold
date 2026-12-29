import { createBlockRuntimeNodeView } from "@/editor/frame/runtime/create-block-runtime-node-view";

import { createPdfEmbedNode } from "./node";
import { pdfEmbedBlockDefinition } from "./pdf-embed-definition";

// Load the layers at registration so a failed CSS preload cannot poison the lazy viewer.
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import "./PdfEmbed.css";

function PdfEmbedRuntimeFallback() {
  return <div aria-hidden="true" className="sc-course-pdf-embed__fallback" />;
}

export const PdfEmbedRuntimeExtension = createPdfEmbedNode({
  addNodeView: () =>
    createBlockRuntimeNodeView({
      className: "sc-course-pdf-embed",
      definition: pdfEmbedBlockDefinition,
      view: {
        fallback: PdfEmbedRuntimeFallback,
        load: async () => {
          const mod = await import("./runtime-view");
          return { default: mod.PdfEmbedRuntimeView };
        },
      },
    }),
});
