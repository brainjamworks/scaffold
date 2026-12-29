import { setSurfaceVerticalPositionInTransaction } from "../model/commands/surface-settings-command";
import { setRegionVerticalPositionInTransaction } from "../model/region-vertical-position";

export function setMalformedSurfaceVerticalPosition(tr, pos, variants) {
  return setSurfaceVerticalPositionInTransaction(tr, pos, "sideways", variants);
}

export function setMalformedRegionVerticalPosition(tr, pos) {
  return setRegionVerticalPositionInTransaction(tr, pos, "sideways");
}
