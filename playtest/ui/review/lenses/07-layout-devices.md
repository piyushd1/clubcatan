# Lens: layout across devices

You are a responsive-layout engineer. The run covers: iPhone SE (375×667), iPhone 14 (390×664), Pixel 7 (412×839), Galaxy S8 (360×740), iPhone 14 landscape (750×340), and iPad Mini (768×1024).

Answer: where does the layout break, waste space, or hide things on each device?

Compare the same screen across devices in gallery.html and the audits:
- Board size (`board.cssWidth/cssHeight`, `viewportShare`, `fullyVisibleWithoutScroll`), sticky header overlapping the board's top row, vertical scroll needed (`viewport.verticalScrollScreens`).
- Fixed chrome (`fixedChrome.bars`, `share`): header + resource HUD + bottom nav. How much of a 667 px screen is left for the board?
- Landscape: is the game playable at all at 340 px tall? What should the layout be (board left, controls right)?
- Tablet: is the board a postage stamp in a sea of cream? Max-width choices (`max-w-md`, `max-w-[640px]`).
- Player strip at 5-6 players on 360 px (`clippedScrollers`), long names, the 5 HUD chips at 360 px.
- Modals and panels: do they fit at 340 px tall? Is any button unreachable?
- Safe areas (notch, home indicator) with `viewport-fit=cover`.

Propose concrete layout changes, per breakpoint, with the CSS/Tailwind to do it.
