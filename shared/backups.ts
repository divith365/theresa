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
  snapshots: BackupSnapshot[];
}

export const BACKUP_WORKFLOW_URL = 'https://github.com/divith365/theresa/actions/workflows/theresa-backup.yml';
