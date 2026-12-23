---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/screens/course/CourseScreen.tsx","src/screens/shell/HomeScreen.tsx","src/screens/level/LevelScreen.tsx","src/screens/teach","src/ui/tokens.css"]
---

# App-wide visual world for 0.7 (Sivakasi Press)

Scope: every screen of the app (student side, Teach, Settings, first run). Mode: Operate. The lesson article is Read.
Audience and job: see PRODUCT.md. Constraints: WCAG 2.1 AA, light, dark and high-contrast themes, reduced motion, plain language, offline (fonts bundled, nothing fetched).
Chosen sketch: `.impeccable/mocks/decision/assigned.html` (Course screen, 1440 x 900).

## Direction contract

THESIS: the app prints learning in flat spot ink. It refuses the category default of soft white cards, lavender gradient washes and drop shadows.

OWN-WORLD: three press inks on white stock: KiTE navy (shell, done work, primary action), KiTE red (keylines, the current item, the "Next" tag; never a whole-region fill), and marigold (one goal or reward block per screen). There are no gradients and no soft shadows. Panels part on 1 to 2 px ink rules. Labels carry a double frame (an outer navy rule and an inner red keyline) and cut marks at the corners. Type is Anek Latin, bundled: a wide setting for titles, normal width for UI, and tabular figures in fixed cells.

STORY: a student sees at once what is printed (done), what is framed in red (next), and what is only keyline (later). They press Start on the one red-framed label.

FIRST VIEWPORT: a solid navy top bar, with the active link underlined in red. The course header is a double-framed label holding the title in wide type, with a 24-cell level counter on its right. Below it, the current module is a press sheet of seven level labels: done ones solid navy, the next one red-framed with Start, locked ones as keylines. Other modules are rows with mini cells. A marigold goal block sits on the right.

FORM: candidate 6 of 7, Sivakasi offset print (matchbox labels, uncut label sheets). seed:f6faaa4a461cdadd

SIGNATURE MOVE: the press sheet. Progress is drawn as a sheet of labels that get printed one by one: keyline, then red frame, then solid ink. It appears on the Course path, the level stepper, Home's continue block and the Teach course stages.

RAISES: focus discipline (one item at full ink, the rest at keyline), from the streaming wall. Ink rules instead of shadows, with destructive actions isolated, from the developer console. Right-aligned running minutes that add up, from the cassette j-card. Tabular figures in fixed cells, with state changes restyling a row and never moving the grid, from the split-flap board.

MOTION: 150 to 200 ms. A label "prints" (fill wipes in) when a level is passed. Nothing else animates, and under reduced motion it changes instantly.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
