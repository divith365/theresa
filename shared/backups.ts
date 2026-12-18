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

export const BACKUP_WORKFLOW_URL = 'https://github.com/divith365/theresa/actions/workflows/theresa-backup.yml';
export const RESTORE_WORKFLOW_URL = 'https://github.com/divith365/theresa/actions/workflows/theresa-restore-preview.yml';
export const DELETE_BACKUP_CONFIRMATION = 'DELETE BACKUP OK';
export const RESTORE_BACKUP_CONFIRMATION = 'RESTORE BACKUP OK';
export const BACKUP_ID_PATTERN = /^\d{8}T\d{6}Z-[a-f0-9]{8}$/;
export const RECOVERY_RESOURCE_PATTERN = /^theresa-restore-[a-z0-9](?:[a-z0-9-]{0,39}[a-z0-9])?$/;

export interface RestorePreviewRequest {
  confirmation: string;
  database: string;
  bucket: string;
}
