import { useRef, useState } from "react";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react";
import { AuthoringHeaderIconButton } from "@scaffold/core/authoring";

import { browserMediaPort } from "./ports/browserMediaPort";
import { resetBrowserArtifact } from "./ports/browserStorageDb";

export function PlaygroundResetButton({ artifactId }: { readonly artifactId: string }) {
  const pending = useRef(false);
  const [status, setStatus] = useState<"idle" | "resetting" | "failed">("idle");

  const reset = async () => {
    if (pending.current) return;
    const ok = window.confirm(
      "Reset this document? Its local draft and publication will be deleted. Other documents and uploaded media will be kept.",
    );
    if (!ok) return;

    pending.current = true;
    setStatus("resetting");
    try {
      const result = await resetBrowserArtifact(artifactId);
      if (result.ok) {
        browserMediaPort.releaseUrls();
        window.location.reload();
        return;
      }
    } catch (cause) {
      reportError(cause);
    }
    pending.current = false;
    setStatus("failed");
  };

  return (
    <>
      <AuthoringHeaderIconButton
        onClick={() => {
          void reset();
        }}
        aria-disabled={status === "resetting"}
        aria-label="Reset playground"
        tooltip="Reset playground"
      >
        <ArrowCounterClockwise size={16} aria-hidden />
      </AuthoringHeaderIconButton>
      {status === "failed" && (
        <span role="alert">Could not reset this document. Try Reset playground again.</span>
      )}
    </>
  );
}
