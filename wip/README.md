# Work-in-progress layouts

Checkpoints from the layout run. They are not the project board; `board.kicad_pcb` in the root changes only when a layout is accepted.

- `ranked-seed3.kicad_pcb`: best of four placement seeds after the ranking route. 10 connections open, 2 differential-pair nets and 3 power nets failing their checks. Trial routing, not finished.
- `routed-0-open.kicad_pcb` (picture: `routed-0-open.png`): the route stage's result on seed 3. Every connection routed (0 open). Still failing: 22 differential-pair nets not coupled, 4 power nets under width, 8 DRC errors (2 courtyard overlaps, 4 hole clearance, 2 items not allowed). Input to the last-mile stage.
