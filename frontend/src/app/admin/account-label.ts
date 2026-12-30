import type { User } from './api';

const installer='demo-package-installer';

// The immutable ID still identifies the actor for inspection, grouping and lookup.
export function accountReference(id:string) {
  return id===installer ? 'Offline package installer' : id;
}

// The installer is identified by a fixed internal ID. Preserve the exact username in
// the account editor and never use a display label in an API call or search.
export function accountLabel({id, username}:User, prefix='') {
  return id===installer && username===id ? 'Built-in installer' : prefix+username;
}
