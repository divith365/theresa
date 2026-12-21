export interface BackupSnapshot {
  id: string;
  completedAt: string;
  databaseBytes: number | null;
  attachmentCount: number | null;
}

export interface BackupRun {
  id: number;
  createdAt: string;
  status: string;
  conclusion: string | null;
}

export interface BackupOverview {
  historyAvailable: boolean;
  workflowAccess: 'ready' | 'not-configured' | 'unavailable';
  latestRun: BackupRun | null;
  backupRunning: boolean;
  latestRestoreRun: BackupRun | null;
  restoreRunning: boolean;
  snapshots: BackupSnapshot[];
}

export interface BackupZipStatus {
  ready: boolean;
  run: BackupRun | null;
}

export const BACKUP_WORKFLOW_URL = 'https://github.com/divith365/theresa/actions/workflows/theresa-backup.yml';
export const RESTORE_WORKFLOW_URL = 'https://github.com/divith365/theresa/actions/workflows/theresa-restore-live.yml';
export const DELETE_BACKUP_CONFIRMATION = 'DELETE BACKUP OK';
export const RESTORE_BACKUP_CONFIRMATION = 'RESTORE LIVE BACKUP OK';
export const BACKUP_ID_PATTERN = /^\d{8}T\d{6}Z-[a-f0-9]{8}$/;
export const PRODUCTION_RESTORE_LOCK_KEY = 'operations/production-restore.lock';
