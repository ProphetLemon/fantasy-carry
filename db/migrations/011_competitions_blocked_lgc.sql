-- Blocked competitions and LGC Rising (odd/tasks/competitions-blocked-lgc.md, S2-S6).
--
-- * blocked_at timestamptz: null = visible, set = blocked. A blocked competition is absent from listings,
--   cannot be joined and its routes answer 404; its stored data (tournaments, played weeks) is kept (S2, S5).
-- * The LES members are deleted once here, when this change is deployed: the user's explicit instruction
--   (S3, verbatim in the task log L1). Irreversible, and only touches les competition_members rows.
-- * LGC Rising is added ready for its 2027 season when Leaguepedia publishes it (S4).

alter table competitions add column blocked_at timestamptz;

update competitions set blocked_at = now() where slug = 'les';

delete from competition_members where competition_id = (select id from competitions where slug = 'les');

insert into competitions (slug, name, leaguepedia_league) values ('lgc', 'LGC Rising', 'League of Legends Game Changers');
