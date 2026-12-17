# Stairwell — FAILED (2026-12-06)

Project tabled. The enclosed multi-level stairwell was never made to work.

## What went wrong

1. **No ceiling hole**: The 2F floor slab zones didn't leave a clear vertical
   penetration for the stairs to exit into. Stairs hit the underside of the
   slab above them.
2. **Door/stair misalignment**: The door position and stair start position
   didn't line up. Player entered the door and the stairs were offset or
   behind them.
3. **Dead-end top**: Interior walls enclosed the landing on all sides at the
   upper floor, trapping the player in a box.
4. **Unreliable verification**: Flat-shaded SwiftShader headless rendering
   made it nearly impossible to confirm geometry was correct via screenshots.
   Multiple iteration cycles produced no visible change to the user.

## Lesson

Enclosed multi-level stairwells with doors, landings, ceiling penetrations,
and alignment constraints are beyond what Hermes can reliably build blind
without user feedback at each intermediate step.

If revisited: open shaft (no enclosing walls), max 2 levels, verify each
step with the user before proceeding to the next.
