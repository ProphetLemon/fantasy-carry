-- Slow on purpose: widens the window for concurrent runs in tests.
select pg_sleep(0.3);
create table slow_a (id int not null);
insert into slow_a values (1);
