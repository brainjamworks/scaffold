/** Returns the first canonical preference supported for number formatting. */
export function resolveUiLocale(...candidates: readonly (string | null | undefined)[]): string {
  for (const candidate of candidates) {
    if (!candidate) continue;

    let canonical: string | undefined;
    try {
      [canonical] = Intl.getCanonicalLocales(candidate);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      continue;
    }

    if (canonical && Intl.NumberFormat.supportedLocalesOf(canonical).length > 0) {
      return canonical;
    }
  }

  return "en";
}
