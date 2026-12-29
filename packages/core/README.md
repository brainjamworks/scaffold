# `@scaffold/core`

Core is Scaffold's platform-neutral React/Tiptap authoring and learner-runtime package. It owns the
editor, runtime renderers, built-in blocks, Course theme definitions, and host port interfaces. It
does not own persistence, LMS protocols, private branding, or arbitrary host CSS.

## Theming boundary

A persisted Course theme and application appearance are different concepts:

- `theme` belongs to the Course document. It contains exact, versioned `{ id, revision }`
  references to one Course design and one Course colour system, plus strict sparse non-colour
  author overrides.
- The built-in default design ID `"scaffold-flow"` (`revision: "1"`) identifies a Course design
  theme only; it is separate from course `mode` and separate from product Flow creation (which
  creates responsive Page content).
- Core owns the built-in design and colour-system registries (`scaffold-flow@1`, `pocket-atlas@1`,
  `scaffold-indigo@1`). Hosts may opt in to additive, pure-data `CourseDesignThemeRevision` and
  `CourseColourSystemRevision` definitions (including allowlisted `tokenOverrides`) through
  `createScaffoldApplication({ courseThemes })` on `@scaffold/core/extensions`. Persisted documents
  and host definitions never inject raw CSS strings, arbitrary fonts, or executable generator
  callbacks, and duplicate revisions fail deterministically at composition time.
- Persisted Course state does not contain resolved style data, copied definition values, or an
  application appearance setting.
- When a saved host design or colour system is unavailable, the saved reference is preserved
  untouched: authoring surfaces explicit author feedback while rendering with a safe built-in
  default, learner runtime falls back silently to the safe default, and reinstalling the host theme
  restores the saved appearance immediately.
- Authoring application mode belongs to the author's local Scaffold preference.
- Course Preview mode follows the current authoring application colour mode without changing the
  persisted Course theme.
- Learner mode comes from the host when supplied and otherwise follows the browser preference.

Course presentation is applied through a scoped Course boundary (`CourseThemeProvider` and
`CourseThemePortalBoundary`). Page, Slideshow, charts, and Course-owned overlays consume the
selected design and colour system from the immutable application scope. Scaffold chrome and
app-owned overlays retain application appearance. Explicit authored presentation remains separate.

## Generic extensions

`@scaffold/core/extensions` is the supported entrypoint for host content-structure extension packs
(Blocks, Layouts, and Surfaces via `defineScaffoldExtensionPack`) and opt-in host Course themes
(`createScaffoldApplication({ packs, courseThemes })`). Each `createScaffoldApplication` call
returns an isolated, immutable application scope so simultaneous hosts never leak capabilities or
themes across boundaries.

## Supported imports

Use the role-based package entrypoints:

```ts
import { ... } from "@scaffold/core/authoring";
import { ... } from "@scaffold/core/runtime";
import { ... } from "@scaffold/core/format";
import { ... } from "@scaffold/core/ports";
import { ... } from "@scaffold/core/extensions";
import "@scaffold/core/styles.css";
```
