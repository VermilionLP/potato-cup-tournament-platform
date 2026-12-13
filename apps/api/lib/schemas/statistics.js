/**
 * Response schema for /players/statistics.
 *
 * The player rows carry many small numbers plus four free-form maps (vs_race,
 * matchups, nemesis/favorite, podiums); the scalars are declared so they take the
 * fast path, and every nesting level keeps additionalProperties so nothing is
 * dropped the day a new field is added.
 */
export const statisticsPlayerSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    id: { type: 'string' },
    display_name: { type: 'string' },
    team: { type: 'string' },
    flag: { type: 'string' },
    last_game_at: { type: ['string', 'null'] },
    main_race: { type: ['string', 'null'] },
    main_race_source: { type: 'string' },
    tournaments_played: { type: 'integer' },
    matches_played: { type: 'integer' },
    matches_won: { type: 'integer' },
    matches_lost: { type: 'integer' },
    match_win_rate: { type: 'number' },
    walkover_wins: { type: 'integer' },
    walkover_losses: { type: 'integer' },
    replays_count: { type: 'integer' },
    maps_played: { type: 'integer' },
    maps_won: { type: 'integer' },
    maps_lost: { type: 'integer' },
    map_win_rate: { type: 'number' },
    avg_game_length: { type: 'number' },
    // nemesis / favorite are left undeclared on purpose: they hold a display name
    // or a raw id depending on the row, and additionalProperties keeps them as-is.
  },
};

export const statisticsResponseSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    players: { type: 'array', items: statisticsPlayerSchema },
    global: {
      type: 'object',
      additionalProperties: true,
      properties: {
        total_players: { type: 'integer' },
        total_tournaments: { type: 'integer' },
        total_matches: { type: 'integer' },
        total_replays: { type: 'integer' },
        avg_game_length: { type: 'number' },
      },
    },
  },
};
