import { type NodeViewProps } from "@tiptap/react";

import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";

import { parseImageBlockData, useResolvedImageBlockSource } from "./ImageBlockModel";
import { ImageBlockSurface } from "./ImageBlockSurface";

export function ImageBlockRuntimeView(props: NodeViewProps) {
  const mediaPort = useMediaPort();
  const data = parseImageBlockData(props.node.attrs["data"]);
  const { failure, resolvedUrl, retry } = useResolvedImageBlockSource(data, mediaPort);

  return (
    <ImageBlockSurface
      recoverNativeFailure
      data={data}
      failure={failure}
      retry={retry}
      resolvedUrl={resolvedUrl}
    />
  );
}
