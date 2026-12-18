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
- `group-draft.js` — 选人仪式 (group draft) of two-stage events: the top
  seeds captain the groups and pick the other players in turn (A → D → C →
  B for four groups, every round); whose turn it is (`draftTurn`), a pick
  or undo (`draftAct`) and the resulting groups (`draftGroups`).
- `group-assign.js` — groups of other two-stage events: snake order by seed
  (`snakeGroups`), or placed by hand in 「管理小组」 with the players nobody
  placed added to the smallest group (`resolveGroups`).
- `ladder-weight.js` — how much an event's games move ladder MMR, by event
  kind (major events more than weekly cups); the server's ladder and the
  site's MMR preview both use it.
- `wrpl.js` — War Thunder replays (.wrpl): the header, binary BLK
  (`decodeBlk`) and what a replay shows (`replaySummary`: map, mission,
  players, teams, kills, vehicles, who won); the byte ranges a preview needs
  (`replayRanges`), so the browser sends only those; the kill timeline from
  the packet stream and the aircraft's flight paths (`eventPackets`,
  `streamEvents`, `readFlight`, `addKills`; the caller decompresses the
  stream); server replay ids and their CDN links.

Plain ES modules without dependencies. Import as
`@potato-cup/shared/banpick.js`; both apps list the package as
`"@potato-cup/shared": "workspace:*"`. Texts are Chinese (the site's
language); the website translates them like any other text.
