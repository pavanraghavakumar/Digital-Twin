import type { GetCurrentUserResponse } from './openapi';
import type { ScopeGrant, Session } from './session';

export class InvalidPayload extends Error {}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(nonempty);
}

/** Only server-granted permissions qualify. A permission on A cannot open B. */
export function verifiedIdentity(user: GetCurrentUserResponse, now = Date.now()): Session {
  const idle = Date.parse(user?.idle_expires_at);
  const absolute = Date.parse(user?.expires_at);
  if (user?.data_origin !== 'synthetic' || !nonempty(user.user_id) || !nonempty(user.username) ||
      !nonempty(user.display_name) || !nonempty(user.csrf_token) || !Number.isSafeInteger(user.user_version) ||
      typeof user.must_change_password !== 'boolean' || !stringList(user.permissions) ||
      !stringList(user.scopes) || !Array.isArray(user.grants) ||
      !Number.isFinite(absolute) || !Number.isFinite(idle) || Math.min(idle, absolute) <= now) {
    throw new InvalidPayload();
  }
  const global = new Set<string>();
  const byExercise = new Map<string, ScopeGrant>();
  const assigned = new Map<string, Set<string>>();
  const identities: string[] = [];
  const assignments = new Set<string>();
  for (const grant of user.grants) {
    if (!grant || !nonempty(grant.role_code) || !stringList(grant.permissions) ||
        (grant.scope_id !== null && (!nonempty(grant.scope_id) || !user.scopes.includes(grant.scope_id)))) {
      throw new InvalidPayload();
    }
    const permissions = grant.permissions.filter((p) => user.permissions.includes(p));
    const scope = grant.scope_id;
    const globalRole = grant.role_code === 'PLATFORM_ADMIN' || grant.role_code === 'SECURITY_AUDITOR';
    const pair = JSON.stringify([grant.role_code, scope]);
    if ((scope === null) !== globalRole || assignments.has(pair) ||
        (globalRole && (grant.generation !== null || grant.content_version !== null))) {
      throw new InvalidPayload();
    }
    assignments.add(pair);
    identities.push(JSON.stringify([grant.role_code, scope, grant.generation, grant.content_version, [...permissions].sort()]));
    if (scope === null) {
      permissions.forEach((p) => global.add(p));
      continue;
    }
    if (!permissions.includes('dt.exercise.read')) continue;
    const roles = assigned.get(scope) ?? new Set<string>();
    roles.add(grant.role_code);
    assigned.set(scope, roles);
    // A logical scope can exist before its first package is activated. Never invent a generation.
    if (grant.generation == null && grant.content_version == null) continue;
    if (!nonempty(grant.generation) || !nonempty(grant.content_version)) throw new InvalidPayload();
    const previous = byExercise.get(scope);
    if (previous && (previous.generation !== grant.generation || previous.version !== grant.content_version)) {
      throw new InvalidPayload();
    }
    byExercise.set(scope, {
      exercise: scope, generation: grant.generation, version: grant.content_version,
      permissions: [...new Set([...(previous?.permissions ?? []), ...permissions])].sort(),
      options: [], decisions: [], links: {},
    });
  }
  return {
    actor: user.user_id, username: user.username, displayName: user.display_name,
    userVersion: user.user_version, roleKey: JSON.stringify(identities.sort()),
    forced: user.must_change_password, csrf: user.csrf_token,
    expiresAt: Math.min(idle, absolute), absolute,
    platformRoles: user.grants.filter(g=>g.scope_id===null).map(g=>g.role_code).sort(),
    permissions: [...global].sort(), grants: [...byExercise.values()].sort((a,b) => a.exercise.localeCompare(b.exercise)),
    assignments: [...assigned].map(([scope,roles]) => ({ scope, roles: [...roles].sort() })),
  };
}
