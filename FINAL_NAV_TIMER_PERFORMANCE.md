# Final navigation, Flow timer and performance pass

## Navigation
- Removed Tests, Exam, Review, Insights, Notebook and Recall from the primary navigation.
- Kept their underlying stored data and page implementations intact; this pass removes the top-level links rather than deleting user records.
- Primary navigation is now Today, Plan, Flow, Study. Plan contains Roadmap and Calendar; Flow contains Flow and Team; Study contains Syllabus, Challenge and Illustrations.
- Changed the Today command-centre action label from “Open Review” to “View Due Work”.
- Shortcuts now cover only the primary destinations.

## Realtime timer
- Starts the ticker after initial page render when a session was restored from local storage.
- Shows a live timer chip in the top bar while a session is running.
- Updates the large Flow timer while Flow is the active page.
- Uses `Date.now()` elapsed-time calculation instead of accumulating interval ticks, so background-tab throttling does not introduce timer drift.
- Timer interval is created only while a focus session is active and stopped when the session ends.

## Performance
- Removed the large fixed blurred pseudo-element background layer.
- Disabled backdrop-filter compositing on panels, cards, dialogs, sticky matrix headers and navigation surfaces. The translucent gradients and borders remain.
- Changed the page background attachment from fixed to scroll.
- Removed page-entry transform/opacity animation and large hover transforms.
- Removed the duplicate Today command-centre render.
- Kept page-specific rendering, lazy-loaded illustrations and the existing single active timer interval.

## Checks
- `python scripts/smoke_check.py`
- `node scripts/academic_logic_check.js`
- 906 question records and image paths validated.
- Primary navigation checked for removed secondary links.
- Realtime timer startup, global clock elements and ticker code checked.

The environment blocked the headless browser navigation request, so this build has static/logic validation but not a fresh interactive browser benchmark. Please still verify the deployed preview on your computer and phone.
