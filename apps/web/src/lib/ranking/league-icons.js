// Ladder league icons (bronze … grandmaster) and the tier marks drawn on
// them. The pictures live in static/sc2-icons/: the site began as a
// StarCraft II tournament tool (S.U.C.K) and kept its league art on
// purpose (see the root AGENTS.md), so the folder keeps its old name.

const LEAGUE_FILES = {
  bronze: "bronze",
  silver: "silver",
  gold: "gold",
  platinum: "platinum",
  diamond: "diamond",
  master: "master",
  grandmaster: "grandmaster",
};

export function leagueIcon(group) {
  const file = LEAGUE_FILES[String(group || "").toLowerCase()];
  return file ? `/sc2-icons/league/${file}.svg` : null;
}

export function tierIcon(tier) {
  const match = String(tier?.key || "").match(/-([123])$/);
  return match ? `/sc2-icons/league/tier-${match[1]}.svg` : null;
}
