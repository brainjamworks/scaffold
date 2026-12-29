import { type NodeViewProps } from "@tiptap/react";
import { useRef } from "react";

import { Button } from "@/ui/components/Button/Button";
import {
  AuthoringChromeKind,
  authoringChromeAttributes,
} from "@/editor/interactions/dom/authoring-chrome";
import { InteractionTargetKind } from "@/editor/interactions/targets/model/interaction-owner-state";
import { getInteractionFacadeStoreForEditor } from "@/editor/interactions/targets/prosemirror/facade/interaction-facade-storage";

import { MediaEmptyAction } from "@/ui/components/app/MediaEmptyAction/MediaEmptyAction";
import { MediaReplaceButton } from "@/ui/components/app/MediaReplaceButton/MediaReplaceButton";
import { nodeViewUiStateKey, useNodeViewOpenState } from "@/editor/prosemirror/node-view-ui-state";
import { type ImageBlockAttrs } from "@scaffold/contracts";
import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";
import { authoringMovementSnapshotChromeAttributes } from "@/editor/movement/view/authoring-movement-presentation";

import {
  FilePickerModal,
  type FilePickerResult,
} from "@/editor/media/authoring/picker/LazyFilePickerModal";
import {
  imageSourceKey,
  needsImageAltReview,
  parseImageBlockData,
  useResolvedImageBlockSource,
} from "./ImageBlockModel";
import { ImageBlockSurface } from "./ImageBlockSurface";

function applyImagePickerResult(result: FilePickerResult): ImageBlockAttrs | null {
  const alt = result.alt?.trim() ? { alt: result.alt } : {};
  if (result.source === "upload" && result.upload) {
    return {
      mode: "managed",
      mediaId: result.upload.id,
      ...alt,
    };
  }
  if (result.source === "browse" && result.browse) {
    return {
      mode: "managed",
      mediaId: result.browse.id,
      ...alt,
    };
  }
  if (result.source === "url" && result.url) {
    return {
      mode: "external",
      src: result.url,
      ...alt,
    };
  }
  return null;
}

export function ImageBlockAuthoringView(props: NodeViewProps) {
  const mediaPort = useMediaPort();
  const pickerTriggerRef = useRef<HTMLButtonElement>(null);
  const data = parseImageBlockData(props.node.attrs["data"]);
  const pickerKey = nodeViewUiStateKey({
    owner: "image-block",
    surface: "file-picker",
    id: props.node.attrs["id"],
  });
  const [open, setOpen] = useNodeViewOpenState(pickerKey);
  const { failure, resolvedUrl, retry } = useResolvedImageBlockSource(data, mediaPort);

  const handlePickerResolved = (result: FilePickerResult) => {
    const next = applyImagePickerResult(result);
    if (!next) return;
    const pos = props.getPos();
    if (pos === undefined) return;
    const current = parseImageBlockData(props.editor.state.doc.nodeAt(pos)?.attrs["data"]);
    const keepsSource = current && imageSourceKey(current) === imageSourceKey(next);
    props.updateAttributes({ data: keepsSource && next.alt === undefined ? current : next });
  };

  const openAltSettings = () => {
    const id: unknown = props.node.attrs["id"];
    if (typeof id !== "string") return;
    getInteractionFacadeStoreForEditor(props.editor).getState().commands.openSettings({
      kind: InteractionTargetKind.Block,
      id,
    });
  };

  return (
    <ImageBlockSurface
      data={data}
      failure={failure}
      retry={retry}
      resolvedUrl={resolvedUrl}
      emptyAction={
        <MediaEmptyAction
          ref={pickerTriggerRef}
          {...authoringMovementSnapshotChromeAttributes()}
          onClick={() => setOpen(true)}
          aria-label="Add image"
          label="Add image"
          className="sc-app-image-block-empty-action"
        />
      }
      replaceAction={
        resolvedUrl ? (
          <MediaReplaceButton
            ref={pickerTriggerRef}
            {...authoringMovementSnapshotChromeAttributes()}
            onClick={() => setOpen(true)}
            aria-label="Replace image"
          />
        ) : null
      }
    >
      {data && (
        <div
          contentEditable={false}
          {...authoringChromeAttributes(AuthoringChromeKind.Trigger)}
          {...authoringMovementSnapshotChromeAttributes()}
        >
          <Button type="button" variant="ghost" size="sm" onClick={openAltSettings}>
            {needsImageAltReview(data) ? "Review image alt text" : "Edit image alt text"}
          </Button>
        </div>
      )}
      <FilePickerModal
        open={open}
        onOpenChange={setOpen}
        kind="media"
        allowedMediaTypes={["image"]}
        defaultMediaType="image"
        title={data ? "Replace image" : "Add image"}
        onResolved={handlePickerResolved}
        returnFocusRef={pickerTriggerRef}
      />
    </ImageBlockSurface>
  );
}
