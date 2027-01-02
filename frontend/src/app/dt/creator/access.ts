import type { AuthService } from '../../core/session';

/** The creator accepts an administrator or an effective, scoped decision owner. */
export function canCreateExercise(auth: AuthService): boolean {
  if (auth.allowed('dt.exercise.manage') && auth.allowed('core.role.manage')) return true;
  if (!auth.allowed('dt.exercise.read')) return false;
  return auth.store.session()?.grants.some(grant =>
    grant.permissions.includes('dt.exercise.read') && grant.permissions.includes('dt.decision.record')
  ) ?? false;
}
