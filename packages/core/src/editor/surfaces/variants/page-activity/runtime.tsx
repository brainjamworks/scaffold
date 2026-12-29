import { SurfaceRuntimeFrame } from "../../runtime/views/SurfaceRuntimeFrame";
import type { SurfaceRuntimeViewProps } from "../../shared/surface-view-props";
import "../../view/variants/page-activity.css";

export function PageActivitySurfaceRuntimeView(props: SurfaceRuntimeViewProps) {
  return (
    <SurfaceRuntimeFrame
      {...props}
      className="sc-page-activity-surface-view sc-page-activity-surface-runtime-view"
    />
  );
}
