-- draw_versions.bracket keeps a projected bracket as JSON: [{ round, matches: [...] }].
-- Those round numbers were written with the old countdown (1 = final), so the stored
-- previews would render upside down. Flip each element in place; one bracket always has
-- as many rounds as it has elements.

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
