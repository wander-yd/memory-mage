# Player language support

Approved goal: Simplified Chinese / English player interface, selected independently on each client. Preserve rune answers, rules, networking, saves and running matches. No deployment in this milestone.

## Stages

1. Complete: shared bilingual message table, settings in home and in-game menus, browser language fallback, local preference persistence, live updates of marked controls without reload or rebuilding game state.
2. Pending: migrate all player copy, dynamic sentences, tutorials, opponent names, status labels, results and network errors to stable message keys. Translate full rules and accessibility labels. Keep developer tools outside scope.
3. Pending: browser scenarios and responsive layout checks for both languages, active match switching, reload persistence and two independent peers.

Stage 1 currently translates selected settings controls only. It is infrastructure, not a completed English UI. Tests: node --test tests/*.test.mjs (96 passed). No browser/device checks or deployment yet.

Implementation: js/shared/i18n.js. Storage key: mmage.language.v1. Explicit stored choice wins; Chinese browser locale uses zh-CN; other locales use en. Storage failure retains the session choice. Only data-i18n marked interface elements are updated; no game, network or campaign state is rewritten. New text belongs in both MESSAGES tables, using named placeholders for complete sentences.
