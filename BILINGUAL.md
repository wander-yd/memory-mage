# Player language support

Approved goal: Simplified Chinese / English player interface, selected independently on each client. Preserve rune answers, rules, saves and running matches. No merge or deployment in this milestone.

## Stages

1. Complete: shared bilingual message table, settings in home and in-game menus, browser language fallback and local preference persistence.
2. Complete: player menus, all six opponents and lesson cards, full rules, combat labels, statuses, results, endless mode, room and network errors, scene names, fullscreen and accessibility labels. Existing English rune answers and card input remain identical in both languages. Developer tool pages are outside scope.
3. Pending: real browser/device scenarios and responsive layout checks in both languages, reload persistence and two independent network peers.

## Behavior and maintenance

- Language key: `mmage.language.v1`. A saved choice wins. Chinese browser locales default to Simplified Chinese; other locales default to English. Blocked storage retains the choice for the session.
- Runtime: `js/shared/i18n.js`. Settings copy is in its `MESSAGES`; remaining copy is in `js/shared/messages.js` (`PLAYER_MESSAGES`). Use matching keys and named placeholders in both languages. Rule HTML is reviewed local text; never insert user content without escaping.
- Language changes update static labels, redraw only menu/result panels, and repaint rune labels and constellation instructions. No reload, new match, ready signal or clock reset. Partial input, locks, claims and connected rooms are preserved. Temporary toasts are dismissed; longer tutorial hints update in place. Already visible combat labels resolve their language when drawn.
- Opponent names, descriptions and lessons are getters, so they use the current language without changing gameplay IDs or numerical tuning.
- Disconnect diagnostics are sent as language-independent data and formatted locally. Older peers' diagnostic strings remain accepted as-is.
- Menu redraws preserve room code, connection selection, disabled controls, focus and scroll. Between-wave refreshes do not score, heal, save or start a wave.

## Verification

`node --test tests/*.test.mjs`: 106 passed.

Includes matching keys/parameters, English-copy completeness, persistent preference and blocked-storage behavior, translated errors, both-language campaign instructions, actual rune UI partial input (S → switch → SU → switch → SUN), partly solved constellation progress, seeded board equality, page-controller memory/recall deadlines and state, between-wave state and locally translated disconnect diagnostics. These are offline DOM fixtures/controller scenarios; they do not establish visual layout or real network behavior.

Real browser verification was attempted but Chromium could not start in this execution environment (`socket() failed: Operation not permitted`). Desktop/mobile layout, actual GPU rendering, fullscreen, two-device networking and real browser reload remain unverified. No deployment performed.

Next action: browser/device verification of both languages on the existing feature branch before merging or deploying.
