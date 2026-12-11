-- Disabled competitions (odd/tasks/competitions-disabled.md, S2-S5).
--
-- * blocked_at (migration 011) is dropped: nothing is hidden any more. Both rows are unblocked first.
-- * disabled_reason text: null = active, 'rosters' = no teams and players fully confirmed yet (LES),
--   'season' = waiting for its new season (LGC Rising). A disabled competition is listed, cannot be
--   joined and its routes answer 404; ingestion is not refused.
update competitions set blocked_at = null;
alter table competitions alter column blocked_at drop default;
alter table competitions drop column blocked_at;
alter table competitions add column disabled_reason text check (disabled_reason in ('rosters', 'season'));
update competitions set disabled_reason = 'rosters' where slug = 'les';
update competitions set disabled_reason = 'season' where slug = 'lgc';
