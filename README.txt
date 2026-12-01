JEE 2027 SOLO BLACK — ALARM SOUND OPTIONS UPDATE
================================================

WEBSITE-ONLY PATCH + TWO SOUND ASSETS
This package updates index.html and adds two alarm audio files under assets/sounds/.
It does not include or replace:
- question-bank.js or question images
- existing PDFs under resources/library/
- vercel.json or other project configuration

SOUND OPTIONS IN SETTINGS → REMINDERS
- Classic tracker chime: the original generated electronic chime (default; preserves existing behaviour)
- Digital warning buzzer: supplied short 2-second MP3
- Facility alarm: supplied approximately 18-second WAV

Use TEST SELECTED SOUND to preview the currently selected option. Preview works before saving. Press SAVE PREFERENCES to store the selection. Alarm volume applies to all three sounds. The chosen sound is used for accountability nudges, task time-limit alerts, and Flow break-finished alerts. The main Flow accountability TEST SOUND button uses the saved selection.

DATA COMPATIBILITY
- Main local storage key remains: jee2027-tracker-v1
- Physics lecture progress key remains: jee2027-vinay-lecture-progress-v1
- Search history key remains: jee2027-search-history-v1
- Existing users retain the classic tracker chime by default until they choose another option.
- The selected sound is stored in preferences and included in JSON backups.

INSTALLATION
1) Extract this ZIP.
2) Copy JEE_2027_Solo_Black/index.html over index.html in the existing project.
3) Copy the two files in JEE_2027_Solo_Black/assets/sounds/ into the same relative assets/sounds/ folder in your project.
4) Copy the updated index.html and assets/sounds/ files into your connected Git repository.
5) Commit and push to main; Vercel should deploy automatically.

Keep using the same browser profile and production URL. Do not clear browser site data.


FLOW INTERFACE UPDATE
Accountability reminder controls are managed exclusively in Settings > Reminders. The duplicate in-session alarm card has been removed from Flow. Alarm scheduling, selected sound, volume, and test playback remain available in Settings. Flow retains the timer, background study behaviour, pause/resume, break countdowns, session notes, manual time entry, and subject time breakdown.
