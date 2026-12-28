import type { Exercise, Management } from '../api';

export type DirectoryRow = Exercise | Management;
export const domains = {
  land: 'Land',
  air: 'Air',
  maritime: 'Maritime',
  logistics: 'Logistics',
  emergency: 'Emergency response',
  'multi-domain': 'Multi-domain',
  other: 'Other',
} as const;
export type Domain = keyof typeof domains;

type Brief = {
  name: string;
  domain: Domain;
  objective: string;
  change?: string;
  versions?: readonly string[];
};

// These describe the supplied fictional scenarios. They are never used to
// derive a result, a live status, an entitlement or a link destination.
const briefs = {
  'EX-NORTH-01': {
    name: 'North Hall readiness', domain: 'logistics', versions: ['1.0.0','1.0.1'],
    objective: 'Resolve conflicting site reports and compare readiness plans for North Hall.',
  },
  'EX-YARD-01': {
    name: 'Glass Yard', domain: 'land',
    objective: 'Explore the yard in 3D and follow the records behind each vehicle, person and site.',
  },
  'EX-AIR-01': {
    name: 'Cloud Field', domain: 'air',
    objective: 'Follow aircraft and ground crews between the apron, runway and airfield facilities.',
  },
  'EX-PORT-01': {
    name: 'Blue Quay', domain: 'maritime',
    objective: 'Inspect harbour activity above and below the water and follow the quayside teams.',
  },
  'EX-LANTERN-01': {
    name: 'Lantern Basin', domain: 'multi-domain',
    objective: 'Watch both fictional stories, then compare their endings on the scorecard.',
  },
  'EX-TRAIL-01': {
    name: 'Ridge Pass convoy', domain: 'land',
    objective: 'Clear Ridge Pass and release the supply convoy.',
    change: 'Fog closes the upper lay-by.',
  },
  'EX-BRIDGE-01': {
    name: 'River crossing', domain: 'land',
    objective: 'Reopen both banks for the relief shuttle.',
    change: 'Rising water covers the lower ramp.',
  },
  'EX-LIFT-01': {
    name: 'Alpine airlift', domain: 'air',
    objective: 'Deliver clinic kits to the alpine landing pad.',
    change: 'Cloud shrouds the spare pad.',
  },
  'EX-RUNWAY-01': {
    name: 'Runway recovery', domain: 'air',
    objective: 'Return the east runway to service.',
    change: 'Debris blocks a service lane.',
  },
  'EX-REEF-01': {
    name: 'Reef passage', domain: 'maritime',
    objective: 'Guide the supply launch through the reef.',
    change: 'High surf closes the outer berth.',
  },
  'EX-DOCK-01': {
    name: 'Tidal dock', domain: 'maritime',
    objective: 'Unload the ferry before the tide turns.',
    change: 'A fender check restricts the auxiliary berth.',
  },
  'EX-DEPOT-01': {
    name: 'Cold-chain relay', domain: 'logistics',
    objective: 'Keep vaccines cold through the depot handover.',
    change: 'The backup chiller trips.',
  },
  'EX-FLOOD-01': {
    name: 'Flood evacuation', domain: 'emergency',
    objective: 'Move riverside residents to high ground.',
    change: 'A footpath floods.',
  },
  'EX-FIRE-01': {
    name: 'Wildfire relief', domain: 'emergency',
    objective: 'Open a smoke-safe relief corridor.',
    change: 'Smoke closes the secondary shelter.',
  },
  'EX-ISLAND-01': {
    name: 'Island lifeline', domain: 'multi-domain',
    objective: 'Transfer relief cargo from the airstrip to the island clinic.',
    change: 'A squall delays the reserve ferry.',
  },
} as const satisfies Record<string, Brief>;

export type Illustration = keyof typeof briefs | 'other';
export interface Profile {
  illustration: Illustration;
  domain: Domain;
  objective: string;
  change?: string;
}

export function profile(row: Pick<DirectoryRow, 'code'|'name'|'package_version'>): Profile {
  // A replacement or custom import may reuse a code. Do not give operators
  // the original package's objective or event schedule after it changes.
  if (Object.hasOwn(briefs, row.code)) {
    const code = row.code as keyof typeof briefs;
    const brief: Brief = briefs[code];
    if (row.name === brief.name && (brief.versions ?? ['1.0.0']).includes(row.package_version)) {
      return {illustration: code, domain: brief.domain, objective: brief.objective, change: brief.change};
    }
  }
  return {illustration:'other', domain:'other', objective:'Review this package’s reports and available views in the digital twin.'};
}

export function searchTerms(text: string) {
  return text.toLowerCase().split(/[\s\-–—_]+/).filter(Boolean);
}

export function directoryEntry(row: DirectoryRow, role: string | undefined) {
  const brief = profile(row);
  const search = searchTerms([row.code, row.name, domains[brief.domain], row.status, role,
    brief.objective, brief.change].join(' ')).join(' ');
  return {row, role, brief, search};
}

export function matches(entry: ReturnType<typeof directoryEntry>, words: string[], domain: string, status: string) {
  return (!domain || entry.brief.domain === domain) && (!status || entry.row.status === status) &&
    words.every(word => entry.search.includes(word));
}
