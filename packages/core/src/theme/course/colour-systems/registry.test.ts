import { describe, expect, it } from "vite-plus/test";

import {
  builtInCourseColourSystemRegistry,
  createCourseColourSystemRegistry,
  type CourseColourSystemRevision,
} from "./registry";
import { SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1 } from "./scaffold-indigo/v1";

describe("Course colour-system registry", () => {
  it("registers the complete Pocket Atlas light and dark colour system", () => {
    const colourSystem = builtInCourseColourSystemRegistry.get({
      id: "pocket-atlas",
      revision: "1",
    });

    expect(colourSystem).toMatchObject({
      id: "pocket-atlas",
      revision: "1",
      label: "Pocket Atlas",
      radix: { accentColor: "violet", grayColor: "sand" },
      semantics: {
        info: "cyan",
        warning: "orange",
        success: "mint",
        error: "tomato",
        correct: "mint",
        incorrect: "tomato",
        completed: "violet",
      },
    });
    expect(colourSystem?.dataSeries.light).toHaveLength(8);
    expect(colourSystem?.dataSeries.dark).toHaveLength(8);
    expect(Object.isFrozen(colourSystem)).toBe(true);
  });

  it("registers the immutable Scaffold Indigo revision 1 definition", () => {
    expect(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1).toEqual({
      id: "scaffold-indigo",
      revision: "1",
      label: "Scaffold Indigo",
      description: expect.any(String),
      radix: { accentColor: "indigo", grayColor: "slate" },
      dataSeries: {
        light: expect.any(Array),
        dark: expect.any(Array),
      },
      semantics: {
        info: "blue",
        warning: "amber",
        success: "green",
        error: "ruby",
        correct: "green",
        incorrect: "ruby",
        completed: "green",
      },
    });
    expect(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1.description.length).toBeGreaterThan(0);
    expect(Object.isFrozen(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1)).toBe(true);
    expect(Object.isFrozen(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1.radix)).toBe(true);
    expect(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1.dataSeries.light).toHaveLength(8);
    expect(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1.dataSeries.dark).toHaveLength(8);
    expect(Object.isFrozen(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1.dataSeries)).toBe(true);
    expect(Object.isFrozen(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1.dataSeries.light)).toBe(true);
    expect(Object.isFrozen(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1.dataSeries.dark)).toBe(true);
    expect(Object.isFrozen(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1.semantics)).toBe(true);
  });

  it("looks up only an exact registered id and revision", () => {
    expect(Object.isFrozen(builtInCourseColourSystemRegistry)).toBe(true);
    expect(Object.isFrozen(builtInCourseColourSystemRegistry.definitions)).toBe(true);
    expect(builtInCourseColourSystemRegistry.get({ id: "scaffold-indigo", revision: "1" })).toBe(
      SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1,
    );
    expect(
      builtInCourseColourSystemRegistry.get({ id: "scaffold-indigo", revision: "2" }),
    ).toBeUndefined();
    expect(builtInCourseColourSystemRegistry.get({ id: "missing", revision: "1" })).toBeUndefined();
  });

  it("rejects duplicate id and revision pairs", () => {
    expect(() =>
      createCourseColourSystemRegistry([
        SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1,
        cloneDefinition(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1),
      ]),
    ).toThrow(/duplicate/i);
  });

  it("rejects missing semantic assignments", () => {
    const definition = cloneDefinition(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1);
    Reflect.deleteProperty(definition.semantics, "warning");

    expect(() => createCourseColourSystemRegistry([definition])).toThrow(/semantic/i);
  });

  it("rejects unsupported Radix accent and gray names", () => {
    const invalidAccent = cloneDefinition(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1);
    Reflect.set(invalidAccent.radix, "accentColor", "brand");
    const invalidGray = cloneDefinition(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1);
    Reflect.set(invalidGray.radix, "grayColor", "cool-gray");

    expect(() => createCourseColourSystemRegistry([invalidAccent])).toThrow(/accent/i);
    expect(() => createCourseColourSystemRegistry([invalidGray])).toThrow(/gray/i);
  });

  it("rejects unsupported semantic scale names", () => {
    const definition = cloneDefinition(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1);
    Reflect.set(definition.semantics, "correct", "success");

    expect(() => createCourseColourSystemRegistry([definition])).toThrow(/semantic/i);
  });

  it("rejects raw CSS colours", () => {
    const definition = cloneDefinition(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1);
    Reflect.set(definition.semantics, "error", "#cc0000");

    expect(() => createCourseColourSystemRegistry([definition])).toThrow(/semantic/i);
  });

  it("rejects incomplete or empty data-series palettes", () => {
    const incomplete = cloneDefinition(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1);
    Reflect.set(incomplete.dataSeries, "light", incomplete.dataSeries.light.slice(0, -1));
    const empty = cloneDefinition(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1);
    Reflect.set(empty.dataSeries.dark, 3, "");

    expect(() => createCourseColourSystemRegistry([incomplete])).toThrow(/data.series/i);
    expect(() => createCourseColourSystemRegistry([empty])).toThrow(/data.series/i);
  });

  it("rejects raw CSS payloads inside data-series palettes", () => {
    for (const payload of [
      "#111111; color: red",
      "url(https://example.com/x)",
      "@import 'a.css'",
    ]) {
      const definition = cloneDefinition(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1);
      Reflect.set(definition.dataSeries.light, 0, payload);

      expect(() => createCourseColourSystemRegistry([definition])).toThrow(/data.series/i);
    }
  });

  it("rejects malformed definitions", () => {
    const definition = cloneDefinition(SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1);
    definition.id = "";

    expect(() => createCourseColourSystemRegistry([definition])).toThrow(/id and revision/i);
  });
});

function cloneDefinition(definition: CourseColourSystemRevision): CourseColourSystemRevision {
  return structuredClone(definition);
}
