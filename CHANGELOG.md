# Changelog

## 2026-12-15

### Type
- Text is set in **Archivo** (Omnibus-Type, SIL OFL), self-hosted as one variable file with weight 100–900 and width 62–125%. It replaces Inter on the landing page, sign-in, the dashboard and the summary report. IBM Plex Mono stays for job names, message IDs and commands.
- Landing headlines use Archivo's wider cut (112% for the hero, 108% for section headings), which gives them more presence. The dashboard keeps the normal width with slightly opened tracking so dense rows stay easy to scan.

### Accessibility
- The quiet text colour (`--label-3`), used for timestamps, notes, table headers and sidebar group names, now has at least 4.5:1 contrast on every surface and tint. It was 4.1:1 in dark mode and 2.3:1 in light.
- The PROD environment tag in light mode goes from 4.4:1 to 5.1:1.
- Subsystem and job-queue rows are no longer `<li role="button">` inside a `<ul>`; they are rows that still work as buttons, including with the keyboard.

### Touch screens
- In the dashboard header, the menu, pause, search and theme buttons are now 40×44 px (were 30 px), and the refresh-interval menu is 44 px tall.
- The compact Overview filters and the "Blocked on a person" buttons are 36 px tall, and the page tabs are 44 px.
- The GitHub and "Open dashboard" buttons in the landing header are 44 px.

### Layout
- The landing hero shows the eye logo above "Lookout for i". The header no longer shows the wordmark at the top of the page; it fades and rises in once the hero logo scrolls under the header, and fades out again on the way back up (instantly with reduced motion).
- A card's filter now drops below its title when there isn't room, instead of running past the card edge (for example on Subsystems and queues with the inspector open).

### Landing page
- The small uppercase labels above section headings and inside capability cells are gone.
- The capability readings are set off by a hairline instead of a box inside each cell.
- The footer has a capped line length and no lone last word.
