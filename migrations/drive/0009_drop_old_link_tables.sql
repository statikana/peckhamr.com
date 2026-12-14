-- Share links and upload links became access keys in 0007 (same tokens, copied into
-- drive_keys). Nothing reads these tables since db24456; on production all 4 rows were
-- confirmed present in drive_keys before this ran. DESTRUCTIVE: drops the old tables.
DROP TABLE IF EXISTS drive_shares;
DROP TABLE IF EXISTS drive_upload_links;
