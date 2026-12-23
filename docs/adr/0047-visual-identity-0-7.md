# 0047 · Visual identity for 0.7: Sivakasi Press

Accepted. Replaces the visual direction in DESIGN.md §2 (the light, airy navy-gradient look of 0.1 to 0.6). Behaviour, wording, the information architecture and the accessibility rules do not change.

## Why

The 0.6 interface reads as a generic learning app: white cards with soft shadows, lavender gradient washes, gradient initials on course covers, and an icon tile beside each number. Nothing in it belongs to KGPractica or to KiTE. For 0.7 the trainer asked for a full redesign with an identity of its own, keeping the KiTE navy and red.

Three directions were sketched on the Course screen and compared with the category standard: Sivakasi Press, Record Note (the college lab record book), and Terminal Wayfinding (airport sign bands). The trainer chose Sivakasi Press.

## Decision

The app is drawn like Tamil Nadu offset print (Sivakasi matchbox labels and uncut label sheets): flat spot ink on white stock.

- **Three inks.** KiTE navy `#2E276C` for the shell, finished work and the primary action. KiTE red `#DA2A28` for keylines, the current item and the "Next" tag. Red may now appear on controls, which replaces the 0.6 rule that kept it on the brand mark only. Red is never a fill for whole regions. Marigold (about `#F2A900`) is a third ink for at most one goal or reward block per screen. Exact values are set in `src/ui/tokens.css` and checked for contrast.
- **Flat.** No gradients and no soft shadows. Panels are separated by 1 to 2 px ink rules. A label has a double frame (an outer navy rule and an inner red keyline) and cut marks at its corners.
- **Signature: the press sheet.** Progress is a sheet of labels: a level not yet open is a keyline, the next level is framed in red, and a finished level is solid navy. It appears on the Course path, the level stepper, Home's continue block and the stages of a Teach course.
- **Type.** Anek Latin (Ek Type, an Indian foundry), under the SIL Open Font License, bundled with the app and never fetched. Its width axis sets titles wide and UI text at normal width. Numbers use tabular figures.
- **Errors stay unmistakable.** Because red is now an accent, an error always carries an icon and words, uses the danger colour from the tokens (a separate, darker red), and never appears as a bare red frame.
- **Themes.** Dark mode prints light inks on deep ink stock with the same roles, and the high-contrast variants keep the rules at full strength. Reduced motion turns the "print" fill into an instant change.

## Consequences

- `src/ui/tokens.css` and the shared components in `src/ui/components` are rebuilt first, then every screen, students' screens first and then Teach and Settings.
- DESIGN.md §2 is rewritten from the finished build at the end of 0.7, not before it, so it describes what shipped.
- Adding the font file makes the app bigger by roughly 100 to 300 KB.
- Tests for behaviour, accessibility and plain language must keep passing unchanged.
