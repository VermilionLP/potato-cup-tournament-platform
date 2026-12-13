-- Rename history and key aliases are gone. A rename keeps the row, so the key still
-- resolves to the player and the response hands the current name back; a merge or a
-- delete removes the row, and the device that held that key simply loses its session
-- (clearing it is the honest answer - it must not resurrect the name). Player
-- creation now happens only in registration, so a stale name cannot mint one either.
DROP TABLE IF EXISTS axsuck.player_key_aliases;
DROP TABLE IF EXISTS axsuck.player_renames;
