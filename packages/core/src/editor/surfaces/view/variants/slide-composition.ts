import {
  isSlideCompositionTitleVisible,
  type RegisteredSlideCompositionSurfaceDefinition,
} from "../../model/slide-composition-definition";

export function slideCompositionDataAttrs(
  definition: RegisteredSlideCompositionSurfaceDefinition,
  settings: unknown,
): Record<string, string | undefined> {
  const parsed: unknown = definition.settingsSchema.parse(settings);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Expected settings for Slide Surface "${definition.id}"`);
  }

  return {
    "data-slide-layout-variant": definition.id,
    "data-slide-layout-composition": definition.slideComposition.id,
    "data-slide-layout-title":
      definition.slideComposition.title === "required"
        ? "required"
        : isSlideCompositionTitleVisible(definition.slideComposition.title, parsed)
          ? "visible"
          : "hidden",
    "data-slide-layout-regions": definition.slideComposition.regions.join(" "),
    "data-slide-layout-orientation": definition.slideComposition.orientation
      ? String("orientation" in parsed ? parsed.orientation : undefined)
      : undefined,
    "data-slide-layout-proportion": definition.slideComposition.proportion
      ? String("proportion" in parsed ? parsed.proportion : undefined)
      : undefined,
  };
}
