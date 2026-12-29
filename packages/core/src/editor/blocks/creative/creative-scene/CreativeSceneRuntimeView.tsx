import { useMemo } from "react";
import type { NodeViewProps } from "@tiptap/react";

import { safeGetPos } from "@/editor/prosemirror/position/node-view-position";
import { resolveOwningRuntimeSurfaceId } from "@/runtime/renderer/runtime-surface-presentation";
import {
  PortableSceneRenderer,
  useActiveSurfacePortableScenePlaybackSource,
} from "@/runtime/scene";
import { compilePortableScene } from "@/scene/model";

import "./CreativeScene.css";

/**
 * Learner-safe runtime view for `creative_scene`.
 * Mounts only C3's `PortableSceneRenderer`, injecting the active Surface's
 * single playback source without introducing any separate clock or timer.
 */
export function CreativeSceneRuntimeView(props: NodeViewProps) {
  const rawData = props.node.attrs["data"];
  const nodeId = typeof props.node.attrs["id"] === "string" ? props.node.attrs["id"] : undefined;

  const compiled = useMemo(() => compilePortableScene(rawData), [rawData]);

  const owningSurfaceId = resolveOwningRuntimeSurfaceId(props.editor.state.doc, () =>
    safeGetPos(props.getPos),
  );
  const playbackSource = useActiveSurfacePortableScenePlaybackSource(owningSurfaceId);

  if (compiled.isErr()) {
    return (
      <div
        className="sc-course-creative-scene__invalid"
        data-creative-scene-runtime="invalid"
        data-node-id={nodeId}
        role="alert"
      >
        Scene unavailable ({compiled.error.length} validation{" "}
        {compiled.error.length === 1 ? "issue" : "issues"}).
      </div>
    );
  }

  return (
    <div
      className="sc-course-creative-scene__runtime"
      data-creative-scene-runtime="ready"
      data-node-id={nodeId}
      data-scene-id={compiled.value.program.sceneId}
    >
      <PortableSceneRenderer program={compiled.value.program} playbackSource={playbackSource} />
    </div>
  );
}
