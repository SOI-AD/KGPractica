# 0059 · Depth in the interface

Accepted. Amends ADR-0047.

College students like the intended users said the interface looked flat and its components 2D. ADR-0047 had banned shadows and gradients on purpose.

- **Only the elements change.** Every view, layout, size, wording and college colour stays.
- **Three heights:** sunken (inputs, locked items, empty cells), level (the page), raised (panels, buttons, answer tiles). What is next is raised the most.
- **The page is grey**, so white panels stand apart from it. Dark mode uses neutral greys instead of navy.
- **One stylesheet, loaded last:** `src/ui/elements.css`. Borders keep their width and turn transparent, and a ring is drawn with a shadow. Nothing moves, and forced colours still show the border.
- State is still never shown by height or colour alone: icons and words stay.

## Considered

- **A new look for every screen** (four sketches with glossy or rounded parts): rejected by the user as looking machine-made.
- **A drawn scene for each module:** rejected, because it changed the layout.

## Limits

- `elements.css` overrides older rules in the other stylesheets. They can be merged later.
