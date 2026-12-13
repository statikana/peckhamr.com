-- peckhamr_drive: the Media app became Studio. Rename only; rows, columns and
-- stored R2 keys are unchanged (older jobs keep their media-jobs/ key prefix).

ALTER TABLE media_jobs RENAME TO studio_jobs;
