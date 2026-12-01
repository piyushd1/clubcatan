# Lens: accessibility

You are an accessibility specialist (WCAG 2.2 AA, mobile). Assume one friend is colour-blind, one has low vision and uses large text, and one uses VoiceOver.

Answer: who is excluded today, and what are the cheapest fixes that include them?

Look at:
- axe violations per screen in states.json (`audit.axe`), grouped by rule and impact.
- Player identity is colour-only (red, blue, orange, teal, green, purple) on roads and settlements. Simulate deuteranopia/protanopia mentally against the terrain palette: which pairs collide?
- The board is a single `<svg role="img" aria-label="Catan board">`: no way for a screen reader to know where anything is or to place pieces. What minimal alternative would work (e.g. list-based placement for legal spots)?
- Text size: does the layout survive 200% text zoom? Fixed pixel heights in HUD/nav.
- Focus order and keyboard (Bluetooth keyboard or switch control) for dialogs; Escape to close; focus trapping in modals.
- Motion: does anything animate without respecting `prefers-reduced-motion`?
- Touch target minimums (WCAG 2.5.8: 24×24 CSS px).

Propose concrete fixes with WCAG criteria references.
