/**
 * Response schema for GET /tournaments/:id, the heaviest read in the app.
 *
 * The declared fields are the ones whose type is uniform across every row of the
 * real dataset (measured, not guessed): a schema that disagrees with a single row
 * makes fast-json-stringify throw and turns a 200 into a 500, so anything
 * variable - null-or-string, null-or-object, the free-form maps - is left to
 * additionalProperties and passes through untouched.
 */
export const tournamentPlayerSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    id: { type: 'string' },
    display_name: { type: 'string' },
    flag: { type: 'string' },
    team: { type: 'string' },
    link: { type: 'string' },
    battle_tags: { type: 'string' },
    bnet_ids: { type: 'string' },
    seed: { type: 'number' },
    registered_at: { type: 'string' },
    ladder_mmr: { type: 'number' },
    ladder_games: { type: 'number' },
    ladder_provisional: { type: 'boolean' },
  },
};

export const tournamentMatchSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    id: { type: 'number' },
    tournament_id: { type: 'string' },
    round: { type: 'number' },
    position: { type: 'number' },
    score1: { type: 'number' },
    score2: { type: 'number' },
    status: { type: 'string' },
    created_at: { type: 'string' },
  },
};

export const tournamentResponseSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string' },
    status: { type: 'string' },
    player_capacity: { type: 'number' },
    hold_third_place: { type: 'number' },
    scheduled_time: { type: 'string' },
    loser_advances: { type: 'number' },
    seed_mode: { type: 'string' },
    best_of: { type: 'number' },
    player_count: { type: 'number' },
    voter_count: { type: 'number' },
    created_at: { type: 'string' },
    updated_at: { type: 'string' },
    players: { type: 'array', items: tournamentPlayerSchema },
    matches: { type: 'array', items: tournamentMatchSchema },
  },
};
