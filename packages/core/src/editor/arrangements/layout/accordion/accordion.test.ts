// @vitest-environment happy-dom

import { expect, it } from "vite-plus/test";

import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { describeLayoutContract } from "@/editor/testing";

import { builtInLayoutRegistry } from "../model/built-in-layout-definitions";
import { createBuiltInLayoutAuthoringTestRegistry } from "@/editor/arrangements/layout/tests/authoring-fixtures";

describeLayoutContract({
  blockDefinitions: builtInBlockRegistry,
  layoutDefinitions: builtInLayoutRegistry,
  layoutAuthoringViews: createBuiltInLayoutAuthoringTestRegistry(),
  layoutId: "accordion",
  expectsLayoutConfiguration: true,
  expectsSectionConfiguration: true,
});

it("declares terminal scrolling for bounded accordion sections", () => {
  expect(builtInLayoutRegistry.getById("accordion")).toMatchObject({
    boundedPlacement: "fill",
    boundedSectionBehavior: "terminal-scroll",
  });
});
