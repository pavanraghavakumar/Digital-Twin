import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map, timeout } from 'rxjs';
import { EDIT_TAG } from '../core/api';
import { InvalidPayload } from '../core/identity';
import type {
  ListUsersData, ListUsersResponse, CreateUserData, CreateUserResponse, UpdateUserData, UpdateUserResponse,
  GrantRoleData, GrantRoleResponse, RevokeRoleData, RevokeRoleResponse,
  GetSettingResponse, UpdateSettingData, UpdateSettingResponse, ListAuditData, ListAuditResponse,
} from '../core/openapi';

export type User = ListUsersResponse['items'][number];
export type Grant = User['grants'][number];
export type Scope = ListUsersResponse['scopes'][number];
export type AuditEvent = ListAuditResponse['items'][number];
export type SettingKey = 'default_page_size' | 'audit_page_size';
export type Filters = Record<string,string>;

function expectVersion(version: number) {
  return { context: new HttpContext().set(EDIT_TAG, '"' + version + '"') };
}

function verified<T extends { data_origin?: string }>(value: T): T {
  if (value?.data_origin !== 'synthetic') throw new InvalidPayload();
  return value;
}

function page<T extends ListUsersResponse | ListAuditResponse>(value: T): T {
  if (!Array.isArray(verified(value).items) || !Number.isSafeInteger(value.total) ||
      value.total < value.items.length || (value.next_cursor != null &&
        (!value.items.length || !value.next_cursor.trim()))) throw new InvalidPayload();
  return value;
}

function user(row: User) {
  if (!verified(row).id || !row.username || !row.display_name || !Number.isSafeInteger(row.version) ||
      !['active', 'disabled'].includes(row.status) || !Array.isArray(row.grants) ||
      row.grants.some(grant => !grant?.id || !grant.role_code)) throw new InvalidPayload();
  return row;
}

function setting(key: SettingKey) {
  return (row: GetSettingResponse) => {
    if (verified(row).key !== key || !Number.isInteger(row.version) || !Number.isInteger(row.value) ||
        row.value < 1 || row.value > 200) throw new InvalidPayload();
    return row;
  };
}

@Injectable({ providedIn: 'root' })
export class AdminApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/admin/';

  users(filters: Filters) {
    return this.http.get<ListUsersResponse>('/api/v1/admin/users' satisfies ListUsersData['url'],
      { params: filters }).pipe(map(value => {
        if (!Array.isArray(page(value).scopes) || value.scopes.some(s => !s.id || !s.code || !s.name)) {
          throw new InvalidPayload();
        }
        value.items.forEach(user);
        return value;
      }));
  }

  create(body: CreateUserData['body']) {
    return this.http.post<CreateUserResponse>(this.base + 'users', body).pipe(timeout(15_000), map(user));
  }

  edit(target: User, body: UpdateUserData['body']) {
    return this.http.patch<UpdateUserResponse>(this.base + 'users/' + encodeURIComponent(target.id), body,
      expectVersion(target.version)).pipe(timeout(10_000), map(user));
  }

  grant(target: User, body: GrantRoleData['body']) {
    return this.http.post<GrantRoleResponse>(this.base + 'users/' + encodeURIComponent(target.id) + '/role-assignments',
      body, expectVersion(target.version)).pipe(timeout(10_000), map(user));
  }

  revoke(target: User, grant: Grant, body: RevokeRoleData['body']) {
    return this.http.post<RevokeRoleResponse>(this.base + 'role-assignments/' + encodeURIComponent(grant.id) + '/revoke',
      body, expectVersion(target.version)).pipe(timeout(10_000), map(user));
  }

  readSetting(key: SettingKey) {
    return this.http.get<GetSettingResponse>(this.base + 'settings/' + key).pipe(map(setting(key)));
  }

  updateSetting(key: SettingKey, version: number, body: UpdateSettingData['body']) {
    return this.http.put<UpdateSettingResponse>(this.base + 'settings/' + key, body,
      expectVersion(version)).pipe(timeout(10_000), map(setting(key)));
  }

  audit(filters: Filters) {
    return this.http.get<ListAuditResponse>('/api/v1/admin/audit' satisfies ListAuditData['url'],
      { params: filters }).pipe(map(value => {
        if (page(value).items.some(row => !Number.isSafeInteger(row.seq) ||
            !row.action || !row.object_type || !Number.isFinite(Date.parse(row.occurred_at)))) throw new InvalidPayload();
        return value;
      }));
  }
}
