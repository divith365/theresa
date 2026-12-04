-- Remove Internal Assessment III (only Internal Assessment I, II, and Model Exam exist)
DELETE FROM marks WHERE exam_id = 'exam-ia3';
DELETE FROM marks_change_log WHERE exam_id = 'exam-ia3';
DELETE FROM upload_logs WHERE exam_id = 'exam-ia3';
DELETE FROM exams WHERE id = 'exam-ia3';
UPDATE exams SET display_order = 3 WHERE id = 'exam-model';
