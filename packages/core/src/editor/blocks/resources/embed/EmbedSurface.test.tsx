// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vite-plus/test";

import { emptyEmbedData } from "./embed-data";
import { EmbedSurface } from "./EmbedSurface";

afterEach(cleanup);

it("keeps the learner source link keyboard reachable and preserves the authored caption", async () => {
  const user = userEvent.setup();
  const caption = "A demonstration of the experiment";
  const url = "youtu.be/example?t=10";
  render(
    <EmbedSurface data={emptyEmbedData({ provider: "youtube", url, caption })} editable={false} />,
  );

  const link = screen.getByRole("link", { name: "Open YouTube in new tab" });
  await user.tab();
  expect(link).toHaveFocus();
  expect(link).toHaveAttribute("href", `https://${url}`);
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(screen.getByTitle(caption)).toHaveAttribute(
    "src",
    "https://www.youtube-nocookie.com/embed/example",
  );
  expect(screen.getByText(caption)).toBeVisible();
});

it.each(["", "javascript:alert(1)", "https://example.com/watch?v=example", "https://youtube.com/"])(
  "offers no fallback link when the stored URL does not resolve for the provider (%s)",
  (url) => {
    render(<EmbedSurface data={emptyEmbedData({ provider: "youtube", url })} editable={false} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole(url ? "alert" : "status")).toBeVisible();
  },
);
