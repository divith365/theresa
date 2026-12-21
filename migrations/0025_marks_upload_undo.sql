ALTER TABLE upload_logs ADD COLUMN marks_undo_count INTEGER;
ALTER TABLE upload_logs ADD COLUMN marks_undo_id TEXT;
ALTER TABLE upload_logs ADD COLUMN marks_undone_at TEXT;

ALTER TABLE marks_change_log ADD COLUMN upload_log_id TEXT;
ALTER TABLE marks_change_log ADD COLUMN previous_row_exists INTEGER;

CREATE INDEX idx_mcl_upload ON marks_change_log(upload_log_id) WHERE upload_log_id IS NOT NULL;
CREATE INDEX idx_mcl_mark ON marks_change_log(marks_id);
