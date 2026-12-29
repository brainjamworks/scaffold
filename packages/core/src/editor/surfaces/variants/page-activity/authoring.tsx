import { SurfaceAuthoringFrame } from "../../authoring/views/SurfaceAuthoringFrame";
import type { SurfaceAuthoringViewProps } from "../../shared/surface-view-props";
import "../../view/variants/page-activity.css";
import "./page-activity.css";

export function PageActivitySurfaceAuthoringView(props: SurfaceAuthoringViewProps) {
  return (
    <SurfaceAuthoringFrame
      {...props}
      className="sc-page-activity-surface-view sc-page-activity-surface-authoring-view"
    />
  );
}
