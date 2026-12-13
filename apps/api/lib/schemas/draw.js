/**
 * Response schemas for the draw endpoints.
 *
 * `additionalProperties: true` on purpose: fast-json-stringify drops undeclared
 * properties, and a schema that is one field behind would silently remove data the
 * page needs. Declaring the hot fields still lets it emit them without the generic
 * path, and anything new survives.
 */
export const roundSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    round: { type: 'integer' },
    matches: { type: 'integer' },
    expectedGap: { type: 'number' },
    blowoutProb: { type: 'number' },
    severity: { type: 'number' },
  },
};

export const bracketMatchSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    position: { type: 'integer' },
    a: { type: ['string', 'null'] },
    b: { type: ['string', 'null'] },
    pA: { type: ['number', 'null'] },
    pB: { type: ['number', 'null'] },
    aReach: { type: ['number', 'null'] },
    bReach: { type: ['number', 'null'] },
    bye: { type: 'boolean' },
  },
};

export const drawAnalysisSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    playerCount: { type: 'integer' },
    size: { type: 'integer' },
    byes: { type: 'integer' },
    totalRounds: { type: 'integer' },
    gapThreshold: { type: 'integer' },
    seedOrder: { type: 'array', items: { type: 'string' } },
    rounds: { type: 'array', items: roundSchema },
    final: roundSchema,
    semifinal: { ...roundSchema, type: ['object', 'null'] },
    firstRound: { type: 'array', items: { type: 'array', items: { type: ['string', 'null'] } } },
    bracket: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: true,
        properties: {
          round: { type: 'integer' },
          matches: { type: 'array', items: bracketMatchSchema },
        },
      },
    },
    finalPairing: { type: ['object', 'null'], additionalProperties: true },
    severity: { type: 'number' },
    blowoutProb: { type: 'number' },
    score: { type: 'number' },
    novelty: { type: ['number', 'null'] },
    funScore: { type: ['number', 'null'] },
  },
};

export const qualityResponseSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    playerCount: { type: 'integer' },
    loserAdvances: { type: 'boolean' },
    gapThreshold: { type: 'integer' },
    current: drawAnalysisSchema,
    auto: { ...drawAnalysisSchema, type: ['object', 'null'] },
  },
};
