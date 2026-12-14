// Geometry for the single-elimination bracket. The live bracket on the
// tournament page and the predicted-bracket preview must line up the same way,
// so both read their numbers from here instead of each carrying a copy.

/**
 * Card and gap sizes for a bracket whose first round holds `matchCount` matches.
 * `compact` narrows the cards and the gaps for phones, where three 160px
 * columns do not fit.
 */
export function bracketSpecsFor(matchCount, { compact = false, dense = false } = {}) {
  // Dense: Liquipedia proportions. No header strip and one tight line per player,
  // so a 16-player bracket fits beside the candidate list instead of scrolling.
  if (dense) {
    return {
      H: 34,
      g: 6,
      G: 12,
      cardWidth: compact ? 'w-32' : 'w-40',
      colGap: compact ? 'gap-3' : 'gap-5',
      slotOffset: 8,
      connMid: 6,
      connWidth: 6,
      connGap: 12,
    };
  }
  if (compact) {
    return {
      H: 50,
      g: 10,
      G: 20,
      cardWidth: "w-32",
      colGap: "gap-4",
      slotOffset: 12,
      connMid: 8,
      connWidth: 8,
      connGap: 16,
    };
  }
  if (matchCount >= 8) {
    return {
      H: 50,
      g: 12,
      G: 24,
      cardWidth: "w-40",
      colGap: "gap-6",
      slotOffset: 16,
      connMid: 12,
      connWidth: 12,
      connGap: 24,
    };
  }
  return {
    H: 50,
    g: 20,
    G: 40,
    cardWidth: "w-40",
    colGap: "gap-8",
    slotOffset: 16,
    connMid: 16,
    connWidth: 16,
    connGap: 32,
  };
}

/**
 * Top offset of every match, in pixels, plus the total column height.
 *
 * The first round is laid out top to bottom in pairs (two cards, a gap, the
 * next pair); every later round sits at the midpoint of the two cards that feed
 * it. `rounds` is [{ round, matches: [{ id }] }] in first-round-first order, and
 * a bye must be present so it keeps occupying its slot.
 */
export function bracketPositions(rounds, specs) {
  if (!rounds?.length) return { positions: {}, centers: {}, totalHeight: 600 };

  const { H, g, G } = specs;
  const positions = {};
  const centers = {};

  // round 1 is the first round; the final is the highest round
  const localMaxRound = Math.max(...rounds.map((r) => r.round));
  const localMinRound = Math.min(...rounds.map((r) => r.round));
  const firstRound = rounds.find((r) => r.round === localMinRound);
  if (!firstRound) return { positions: {}, centers: {}, totalHeight: 600 };

  const firstRoundMatches = firstRound.matches;
  firstRoundMatches.forEach((m, idx) => {
    const pairIdx = Math.floor(idx / 2);
    const isEven = idx % 2 === 0;
    const top = isEven
      ? pairIdx * (2 * H + g + G)
      : pairIdx * (2 * H + g + G) + H + g;
    positions[m.id] = { top, height: H };
    centers[m.id] = top + H / 2;
  });

  for (let rNum = localMinRound + 1; rNum <= localMaxRound; rNum += 1) {
    const roundData = rounds.find((r) => r.round === rNum);
    const prevRoundData = rounds.find((r) => r.round === rNum - 1);
    if (!roundData || !prevRoundData) continue;

    roundData.matches.forEach((m, idx) => {
      const parent1 = prevRoundData.matches[idx * 2];
      const parent2 = prevRoundData.matches[idx * 2 + 1];
      let center = 0;
      if (parent1 && parent2) center = (centers[parent1.id] + centers[parent2.id]) / 2;
      else if (parent1) center = centers[parent1.id];
      else center = idx * 300 + 150;
      const top = center - H / 2;
      positions[m.id] = { top, height: H };
      centers[m.id] = center;
    });
  }

  const totalHeight =
    firstRoundMatches.length > 0
      ? Math.ceil(firstRoundMatches.length / 2) * (2 * H + g + G) - G
      : 600;

  return { positions, centers, totalHeight };
}