-- draw_versions.bracket keeps a projected bracket as JSON: [{ round, matches: [...] }].
-- Same mapping: flipping twice restores the previous numbering.

UPDATE axsuck.draw_versions d
   SET bracket = (
     SELECT jsonb_agg(
              jsonb_set(elem, '{round}', to_jsonb(total.rounds + 1 - (elem->>'round')::int))
              ORDER BY ordinality
            )
       FROM jsonb_array_elements(d.bracket) WITH ORDINALITY AS t(elem, ordinality),
            LATERAL (SELECT jsonb_array_length(d.bracket) AS rounds) total
   )
 WHERE d.bracket IS NOT NULL
   AND jsonb_typeof(d.bracket) = 'array'
   AND jsonb_array_length(d.bracket) > 0;
