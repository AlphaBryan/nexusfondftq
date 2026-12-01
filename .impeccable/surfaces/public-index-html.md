---
version: 1
slug: "public-index-html"
primary_target: "public/index.html"
related_targets: []
---

## Direction contract

THESIS: A work item's status is where it sits in the rack and the color of its holder clip — never a decorative pill bolted onto an otherwise generic card grid. Refuses the default AI-dashboard arrangement of rounded icon tiles, neutral list rows, and a single stray accent color.

OWN-WORLD: Charcoal/graphite ground (#15171a). Three meaningful holder-clip colors only — amber #e8a23c (active/needs attention), red #d8604a (stale/blocked), blue #4a90c2 (new) — never used decoratively elsewhere. IBM Plex Sans for labels, IBM Plex Mono for every number (counts, IDs, durations, percentages), genuinely tabular. Dense rows with 1px dividers, no card shadows, no rounded pill badges for state — a vertical clip bar instead.

STORY: A dev opens the dashboard and reads, in order: how many items are theirs, how many are stale, which ones need action now (clip color), then clicks straight into the item, the PR, or a Copilot action. Nothing decorative stands between them and the one blocked item.

FIRST VIEWPORT: Left rail, fixed 232px, nav grouped by section (Overview, Azure DevOps, Copilot, Compte). Top row: four tabular-number KPI tiles. Below: a dense rack list — each row a colored clip bar, mono ID, title, project, state pill, relative time. The primary action is the row itself, not a separate button column.

FORM: Air traffic control flight-strip board — assigned direction (grounded candidate 6, dealt by the roll), raised with the Ikeda-datamatics data-restraint discipline (color only ever carries data meaning) and the acetate manual's single-type-size rank discipline (hierarchy via weight/case, not size proliferation). seed:07d769b2aca37628

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
