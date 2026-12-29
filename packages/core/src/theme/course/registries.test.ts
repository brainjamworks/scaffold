import { PersistedCourseThemeSchema } from "@scaffold/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  EXAMPLE_HOST_EDITORIAL_COLOUR_SYSTEM_V1,
  EXAMPLE_HOST_EDITORIAL_DESIGN_V1,
  EXAMPLE_SECOND_HOST_COLOUR_SYSTEM_V1,
  EXAMPLE_SECOND_HOST_DESIGN_V1,
  createExampleHostThemeExtension,
  createSecondHostThemeExtension,
} from "./fixtures/host-course-theme-fixture";
import { SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1 } from "./colour-systems/scaffold-indigo/v1";
import { SCAFFOLD_FLOW_DESIGN_V1 } from "./designs/scaffold-flow/v1/definition";
import { builtInCourseThemeRegistries, createCourseThemeRegistries } from "./registries";

describe("createCourseThemeRegistries", () => {
  it("isolates simultaneous host registries without mutating Core built-ins", () => {
    const hostA = createCourseThemeRegistries(createExampleHostThemeExtension());
    const hostB = createCourseThemeRegistries(createSecondHostThemeExtension());
    const coreOnly = createCourseThemeRegistries();

    expect(Object.isFrozen(hostA)).toBe(true);
    expect(Object.isFrozen(hostB)).toBe(true);
    expect(hostA.designs.get({ id: "acme-editorial", revision: "1" })).toEqual(
      EXAMPLE_HOST_EDITORIAL_DESIGN_V1,
    );
    expect(hostA.colourSystems.get({ id: "acme-forest", revision: "1" })).toEqual(
      EXAMPLE_HOST_EDITORIAL_COLOUR_SYSTEM_V1,
    );
    expect(hostA.designs.get({ id: "beacon-studio", revision: "1" })).toBeUndefined();

    expect(hostB.designs.get({ id: "beacon-studio", revision: "1" })).toEqual(
      EXAMPLE_SECOND_HOST_DESIGN_V1,
    );
    expect(hostB.colourSystems.get({ id: "beacon-amber", revision: "1" })).toEqual(
      EXAMPLE_SECOND_HOST_COLOUR_SYSTEM_V1,
    );
    expect(hostB.designs.get({ id: "acme-editorial", revision: "1" })).toBeUndefined();

    expect(coreOnly.designs.get({ id: "acme-editorial", revision: "1" })).toBeUndefined();
    expect(coreOnly.designs.get({ id: "beacon-studio", revision: "1" })).toBeUndefined();
    expect(
      builtInCourseThemeRegistries.designs.get({ id: "acme-editorial", revision: "1" }),
    ).toBeUndefined();
  });

  it("fails deterministically on duplicate design or colour-system revisions", () => {
    expect(() =>
      createCourseThemeRegistries({
        designs: [structuredClone(SCAFFOLD_FLOW_DESIGN_V1)],
      }),
    ).toThrow("Duplicate Course design revision: scaffold-flow@1");

    expect(() =>
      createCourseThemeRegistries({
        designs: [
          structuredClone(EXAMPLE_HOST_EDITORIAL_DESIGN_V1),
          structuredClone(EXAMPLE_HOST_EDITORIAL_DESIGN_V1),
        ],
        colourSystems: [structuredClone(EXAMPLE_HOST_EDITORIAL_COLOUR_SYSTEM_V1)],
      }),
    ).toThrow("Duplicate Course design revision: acme-editorial@1");

    expect(() =>
      createCourseThemeRegistries({
        colourSystems: [structuredClone(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1)],
      }),
    ).toThrow("Duplicate Course colour-system revision: scaffold-indigo@1");

    expect(() =>
      createCourseThemeRegistries({
        colourSystems: [
          structuredClone(EXAMPLE_HOST_EDITORIAL_COLOUR_SYSTEM_V1),
          structuredClone(EXAMPLE_HOST_EDITORIAL_COLOUR_SYSTEM_V1),
        ],
      }),
    ).toThrow("Duplicate Course colour-system revision: acme-forest@1");
  });

  it("fails deterministically when a host design references an unknown default colour system", () => {
    expect(() =>
      createCourseThemeRegistries({
        designs: [structuredClone(EXAMPLE_HOST_EDITORIAL_DESIGN_V1)],
      }),
    ).toThrow(
      "Course design acme-editorial@1 references unknown default colour system acme-forest@1",
    );
  });

  it("rejects raw CSS or host token overrides inside persisted documents", () => {
    const withRawCss = {
      schemaVersion: 1,
      design: { id: "acme-editorial", revision: "1" },
      colourSystem: { id: "acme-forest", revision: "1" },
      overrides: {},
      css: ".sc-course { color: red; }",
    };
    const withTokenOverrides = {
      schemaVersion: 1,
      design: { id: "acme-editorial", revision: "1" },
      colourSystem: { id: "acme-forest", revision: "1" },
      overrides: {
        tokenOverrides: { "--sc-container-flow-gap": "2rem" },
      },
    };

    expect(PersistedCourseThemeSchema.safeParse(withRawCss).success).toBe(false);
    expect(PersistedCourseThemeSchema.safeParse(withTokenOverrides).success).toBe(false);
  });
});
