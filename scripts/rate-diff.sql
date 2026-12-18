-- Compare every rate schedule, including class conditions and fixed-amount
-- units. Older prepared runs captured general rates only. Their comparisons
-- stay valid for those rates, with an explicit note about the missing base.
with baseline_shape as (
  select exists (select 1 from pg_attribute
    where attrelid = 'baseline.rates'::regclass and attname = 'class' and not attisdropped) as has_classes
), previous as (
  select state, type, code, coalesce(to_jsonb(b)->>'class', 'general') as class,
    rate, (to_jsonb(b)->>'rate_interstate')::numeric as rate_interstate,
    coalesce(to_jsonb(b)->>'applies_when', '') as applies_when, starts_on, ends_on
  from baseline.rates b
), current_rates as (
  select state, type, code, class, rate,
    case when has_classes then rate_interstate end as rate_interstate,
    applies_when, starts_on, ends_on
  from tax_rates cross join baseline_shape
  where has_classes or class = 'general'
), was_rates as (
  select state, type, code, class, applies_when,
    string_agg(rate::text || case when rate_interstate is not null then ' (interstate ' || rate_interstate::text || ')' else '' end,
      ' ' order by rate, rate_interstate) as value
  from previous where :'day'::date between starts_on and ends_on group by 1, 2, 3, 4, 5
), now_rates as (
  select state, type, code, class, applies_when,
    string_agg(rate::text || case when rate_interstate is not null then ' (interstate ' || rate_interstate::text || ')' else '' end,
      ' ' order by rate, rate_interstate) as value
  from current_rates where :'day'::date between starts_on and ends_on group by 1, 2, 3, 4, 5
), moved as (
  select coalesce(n.state, w.state) state, coalesce(n.type, w.type) type,
    coalesce(n.code, w.code) code, coalesce(n.class, w.class) class,
    coalesce(n.applies_when, w.applies_when) applies_when,
    w.value was, n.value now,
    case when w.value is null then 'added' when n.value is null then 'removed' else 'changed' end how
  from now_rates n full join was_rates w using (state, type, code, class, applies_when)
  where n.value is distinct from w.value
  union all
  select n.state, n.type, n.code, n.class, n.applies_when, null,
    n.rate::text || case when n.rate_interstate is not null then ' (interstate ' || n.rate_interstate::text || ')' else '' end,
    'announced from ' || n.starts_on
  from current_rates n
  where n.starts_on > :'day'::date and not exists (select 1 from previous w where
    (w.state, w.type, w.code, w.class, w.applies_when, w.starts_on, w.ends_on, w.rate, w.rate_interstate)
      is not distinct from
    (n.state, n.type, n.code, n.class, n.applies_when, n.starts_on, n.ends_on, n.rate, n.rate_interstate))
  union all
  select w.state, w.type, w.code, w.class, w.applies_when,
    w.rate::text || case when w.rate_interstate is not null then ' (interstate ' || w.rate_interstate::text || ')' else '' end,
    null, 'withdrawn from ' || w.starts_on
  from previous w
  where w.starts_on > :'day'::date and not exists (select 1 from current_rates n where
    (w.state, w.type, w.code, w.class, w.applies_when, w.starts_on, w.ends_on, w.rate, w.rate_interstate)
      is not distinct from
    (n.state, n.type, n.code, n.class, n.applies_when, n.starts_on, n.ends_on, n.rate, n.rate_interstate))
), report as (
  select 'rate' as kind, state, type || ':' || code
      || case when class <> 'general' then ' [' || class || ']' else '' end
      || case when applies_when <> '' then ' (' || regexp_replace(applies_when, '[[:space:]]+', ' ', 'g') || ')' else '' end as item,
    coalesce(was, '') as before, coalesce(now, '') as after, how as change
  from moved
  union all
  select 'summary', state, count(*) filter (where how = 'added')::text,
    count(*) filter (where how = 'removed' or how like 'withdrawn%')::text,
    count(*) filter (where how = 'changed')::text, count(*) filter (where how like 'announced%')::text
  from moved group by state
  union all
  select 'note', '', 'Baseline contains general rates only; prepare a new run for a comparison of all classes.', '', '', ''
  from baseline_shape where not has_classes
)
select * from report order by kind, state, item, change;
