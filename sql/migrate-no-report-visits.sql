-- Site visits and meetings never need a report.
-- Older rows may still be saved as "pending"; set them to not applicable.
-- Safe to run more than once.
update sites
set report_status = 'not_applicable',
    report_duration_days = 0
where site_type in ('site_visit', 'meeting')
  and (report_status is distinct from 'not_applicable' or coalesce(report_duration_days, 0) <> 0);
