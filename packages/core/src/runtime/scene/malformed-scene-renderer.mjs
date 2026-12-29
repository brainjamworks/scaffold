import { createElement } from "react";
import { PortableSceneRenderer } from "./PortableSceneRenderer";

export function createMalformedSceneElement() {
  return createElement(PortableSceneRenderer, { scene: { schemaVersion: 1 } });
}
