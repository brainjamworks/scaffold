# Formatting preferences and language

Scaffold uses `uiLocale` to format numbers in an individual editor or learner view. The current messages are English. A German preference can display a reflection count as `1.200 / 4.000` while the field label remains “Your reflection”. The saved reflection, its identifier and its Unicode code point limit stay the same.

## Choose the preference at the host boundary

- For direct embeds, pass an optional BCP 47 language tag to `ScaffoldAuthoringEntry` or `ScaffoldLearnerApp`. Core defaults to `en`. Authoring Preview inherits the authoring preference.
- Playground reads the ordered browser languages and then the browser language at mount. Its static English bootstrap page describes the message language.
- Moodle and XBlock pass candidate preferences to their inner frames at initialization. Start with the explicit host preference, then the outer page language, ordered browser languages and browser language. Resolve inside the frame. An iframe has its own document language.

Use `resolveUiLocale` from `@scaffold/core/ports` to select the first canonical tag supported by `Intl.NumberFormat`. Skip malformed or unsupported tags. Fall back to `en` when none resolve. Keep preferences local to each mounted root so sibling editors can use different formats.

## Add a formatted control

Read `useUiLocale()` at the presentation boundary and pass it to formatters. Keep the raw number for slider values, scores, time comparisons and event payloads. Format visible values and accessible descriptions together. For frequently updated media controls, reuse number formatters for the active preference.

Keep sentence templates and singular or plural choices in the language of the message. The Quiz presentation helpers illustrate this separation. Preserve authored titles, transcript language and text. Leave machine timestamps, elapsed-time calculations, persistent keys and IDs independent of display formatting.

## Find the owner of a message

| Copy or value                                               | Where to make the change                                                                                                                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Frame titles, bootstrap errors and loading states           | Start in the adapter that creates the frame. Moodle supplies its outer load error through its language pack. Check the inner loading and recovery UI separately.   |
| Field validation, command refusals and status announcements | Keep typed reasons at the command or validation boundary. Map them to complete sentences in the field, dialog or live region that presents them.                   |
| Quiz points, thresholds and timed announcements             | Use Core's shared Quiz presentation helpers for Block and Slide Quiz. Keep the whole-percent result rounding separate from the precision of an authored pass mark. |
| Audio time, speed and volume                                | Update AudioPlayer's visible labels and slider descriptions together. Leave native media values numeric.                                                           |
| Reflection length                                           | Display the locale-formatted count in RevealReflect. Count and clamp the original Unicode code points before formatting.                                           |
| Document titles, question content and transcript cues       | Preserve the author's wording and language through save and publication. Keep generated interface labels separate from authored text.                              |

When reviewing date-like values, check whether a person actually sees a date. The current Quiz deadlines, storage timestamps and event times are machine values. A future calendar display needs an explicit time zone decision in addition to a formatting preference.

## Check direction independently

A number format does not establish reading direction. Use the actual layout direction of a horizontal widget when matching arrow keys to visible neighbours. Preserve document order and keep physical coordinates and elapsed-time axes explicit. Isolate mixed-language labels from surrounding controls.

Exercise both directions, long labels, malformed preferences, a non-Latin numbering system and two concurrent roots. Check keyboard focus and cursor movement with the real editable view. Compare saved content and IDs before and after navigation. For a new label, include its accessible name, loading state and error announcements in the copy review.
