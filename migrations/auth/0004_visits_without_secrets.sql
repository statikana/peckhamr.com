-- Visits kept the whole address, and with it the tokens of share links and pairing codes. Only the
-- path is written down now (status/metrics.ts); what was there already is cut the same way.
UPDATE page_views SET path = '/cosmo/k/a-link/' WHERE path LIKE '/cosmo/k/%';
UPDATE page_views SET path = substr(path, 1, instr(path, '?') - 1) WHERE instr(path, '?') > 0;
-- The visitors page follows the same rule as the rest of Status.
DROP TABLE IF EXISTS metrics_grants;
