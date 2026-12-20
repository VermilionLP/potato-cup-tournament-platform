# @potato-cup/shared

Rules the API (`apps/api`) and the website (`apps/web`) must apply the same
way, kept in one place so they cannot drift apart:

- `banpick.js` — Ban / Pick: rules, state transitions (`step`), the server's
  logged actions (`act`, `actionProblem`, undo and reset by replaying the
  log), the website's local preview (`localAct`) and who may do what
  (`mayAct`).
- `vehicle-pools.js` — vehicle pool templates: cleaning vehicles and
  templates for storage, and which template an event uses
  (`resolveTemplate`).
- `round-format.js` — games per match for each bracket round ("BO3" on a
  round header): the round keys, valid best-ofs and scores that can end one.
- `group-assign.js` — groups of two-stage events: snake order by seed
  (`snakeGroups`), or placed by hand in 「管理小组」 with the players nobody
  placed added to the smallest group (`resolveGroups`).
- `ladder-weight.js` — how much an event's games move ladder MMR, by event
  kind (major events more than weekly cups); the server's ladder and the
  site's MMR preview both use it.
- `ladder-elo.js` — the ladder's Elo rule: starting MMR, K by games played
  (`kForGames`), `expectedScore` and how much a game against a player still
  in placement counts (`opponentConfidence`).
- `event-format.js` — format numbers: fewest players per format, Swiss and
  round-robin round counts, group count and labels.
- `contact.js` — players' QQ / Discord in `battle_tags`: reading them
  (`parseContact`) and the rules for valid values (`contactProblem`).
- `wrpl.js` — War Thunder replays (.wrpl): the header, binary BLK
  (`decodeBlk`) and what a replay shows (`replaySummary`: map, mission,
  players, teams, kills, vehicles, who won); the byte ranges a preview needs
  (`replayRanges`), so the browser sends only those; the kill timeline from
  the packet stream and the aircraft's flight paths (`eventPackets`,
  `streamEvents`, `readFlight`, `addKills`; the caller decompresses the
  stream); server replay ids and their CDN links.
- `result-image.js` — the words on a finished event's results image (info
  line, rewards, most played vehicle): the website's 「分享到 Discord」 image
  and the Discord bot's final standings picture say the same.

Plain ES modules without dependencies. Import as
`@potato-cup/shared/banpick.js`; both apps list the package as
`"@potato-cup/shared": "workspace:*"`. Texts are Chinese (the site's
language); the website translates them like any other text.
