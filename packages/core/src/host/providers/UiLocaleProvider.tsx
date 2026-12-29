import { createContext, useContext, useMemo, type ReactNode } from "react";

import { resolveUiLocale } from "@/host/ports/ui-locale";

const UiLocaleContext = createContext("en");

export function UiLocaleProvider({
  children,
  uiLocale,
}: {
  children: ReactNode;
  uiLocale: string | undefined;
}) {
  const locale = useMemo(() => resolveUiLocale(uiLocale), [uiLocale]);
  return <UiLocaleContext.Provider value={locale}>{children}</UiLocaleContext.Provider>;
}

/** Returns the UI formatting locale for this React tree. */
export function useUiLocale(): string {
  return useContext(UiLocaleContext);
}
