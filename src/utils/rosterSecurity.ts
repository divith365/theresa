import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../api/hooks';
import type { RosterSecurityAction } from '../types';

export const rosterSecurity: Record<RosterSecurityAction, { label: string; description: string; result: string }> = {
  LOCK: { label: 'Lock', description: 'The selected accounts will be unable to sign in until an admin unlocks them.', result: 'locked' },
  UNLOCK: { label: 'Unlock', description: 'The selected accounts can sign in with their existing PINs. Failed attempts will be cleared.', result: 'unlocked' },
  RESET_PIN: { label: 'Reset PIN', description: 'This clears the saved PIN and unlocks the selected accounts. Each person will choose a new six-digit PIN on their next login.', result: 'set to Pending PIN' },
};

export function refreshRosterSecurity(client: QueryClient) {
  for (const key of [
    queryKeys.lockedUsers, queryKeys.adminStats, queryKeys.adminActionLogs,
    ['roster-accounts'], ['students'], ['student'], ['teachers'], ['teacher'], ['search'],
  ]) {
    void client.invalidateQueries({ queryKey: key });
  }
}
