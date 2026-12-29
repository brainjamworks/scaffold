import { defineSurfaceSettingsConfiguration } from "../../authoring/shared/surface-settings-configuration";

/**
 * Explicit surface configuration for the compact page-activity surface.
 *
 * Delegates to the shared surface-settings builders identically to
 * page-default without introducing arbitrary per-variant metadata.
 */
export const pageActivitySurfaceConfiguration = defineSurfaceSettingsConfiguration();
