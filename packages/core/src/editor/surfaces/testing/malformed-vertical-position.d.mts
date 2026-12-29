import type { Transaction } from "@tiptap/pm/state";

import type { SurfaceVariantLookup } from "../model/surface-variant-registry";

export function setMalformedSurfaceVerticalPosition(
  tr: Transaction,
  pos: number,
  variants: SurfaceVariantLookup,
): Transaction | null;
export function setMalformedRegionVerticalPosition(
  tr: Transaction,
  pos: number,
): Transaction | null;
