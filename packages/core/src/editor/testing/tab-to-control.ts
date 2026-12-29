import { server, userEvent } from "vite-plus/test/browser/context";

export function usesMacWebKitNavigation() {
  return server.browser === "webkit" && /Mac/.test(navigator.platform);
}

export async function tabToControl() {
  // Playwright's macOS WebKit uses Option-Tab to include button controls.
  if (usesMacWebKitNavigation()) {
    await userEvent.keyboard("{Alt>}{Tab}{/Alt}");
    return;
  }
  await userEvent.tab();
}
