import { Theme as RadixTheme, type ThemeProps as RadixThemeProps } from "@radix-ui/themes";

/** Shared primitive for the App and Course providers. Each provider owns its token mapping. */
export const Theme = RadixTheme;
export type ThemeProps = Pick<
  RadixThemeProps,
  "accentColor" | "grayColor" | "panelBackground" | "radius" | "scaling"
>;
