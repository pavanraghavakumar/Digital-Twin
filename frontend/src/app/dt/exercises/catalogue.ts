import type { StoredBrief } from '../../core/openapi';
import type { Exercise, Management } from '../api';

export type DirectoryRow = Exercise | Management;
export const domains = {
  land: 'Land',
  air: 'Air',
  maritime: 'Maritime',
  logistics: 'Logistics',
  equipment: 'Equipment',
  'multi-domain': 'Multi-domain',
  emergency: 'Emergency response',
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
const historical = {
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

type Code = keyof typeof historical;
export type Illustration = Code | 'other';

/** Instructions for a specific training package, separate from its saved evidence and results. */
export interface Training {
  area:string;
  inspect:string;
  capture?:string;
  captureAtStart?:boolean;
  compare:string;
  check:string;
  schedule?:{deadline:number;effort:number};
  authored?:StoredBrief;
}
type TrainingBrief = Omit<Brief,'versions'> & {training:Training};

// The ten collection exercises share a 60-minute horizon and two feed pauses.
// The objective deadline is measured from the exercise start, not from the pause.
function collection(area:string,inspect:string,alternative:string,deadline:number,effort:number,check:string):Training {
  return {area,inspect,compare:'Compare Current plan with '+alternative+'.',schedule:{deadline,effort},check};
}

const readiness:Record<Code,TrainingBrief> = {
  'EX-NORTH-01': {
    name:'North Hall garrison readiness',domain:'land',
    objective:'Complete the garrison readiness check by 10:00.',
    training:{
      area:'North Hall garrison',inspect:'Check the 09:24 availability conflict for TF-02. Review the equipment store and garrison desk reports.',
      capture:'Capture the 09:30 baseline. Record any justified availability assumption for TF-02.',
      compare:'Compare Current plan with an alternative inspection and equipment schedule against the 10:00 deadline.',
      check:'Explain which availability assumption changed the result and cite the report behind it.',
    },
  },
  'EX-AIR-01': {
    name:'Cloud Field airbase readiness',domain:'air',
    objective:'Verify the airbase status report by 14:10.',
    training:{
      area:'Cloud Field airbase',inspect:'Find POST-01 and check the report time at each pause from 14:05 to 14:08.',
      capture:'Capture one baseline with the stale report at 14:07. Capture a second after the duty desk update at 14:08.',
      compare:'Compare Reporting check and Rapid duty check on each baseline. Keep the 14:10 deadline fixed.',
      check:'Identify which evidence was current at handover and whether the check finished by 14:10.',
    },
  },
  'EX-PORT-01': {
    name:'Blue Quay naval support',domain:'maritime',
    objective:'Complete naval support service by 11:25.',
    training:{
      area:'Blue Quay',inspect:'Locate BERTH-01. Review the naval service crew record and its latest availability.',
      capture:'Capture the service berth at 11:00, before advancing the exercise clock.',captureAtStart:true,
      compare:'Compare Service crew of 3 and Service crew of 4 against the 11:25 deadline and 90 staff-minute limit.',
      check:'Compare the recorded service receipt with the selected projection and the 11:25 deadline.',
    },
  },
  'EX-YARD-01': {
    name:'Glass Yard depot inspection',domain:'logistics',
    objective:'Complete the depot inspection by 09:40.',
    training:{
      area:'Glass Yard depot',inspect:'Check the training hall, service bay and handover desk in the depot register.',
      capture:'Capture the depot readiness register at 09:00, before advancing the exercise clock.',captureAtStart:true,
      compare:'Compare Single depot section and Parallel depot sections across the three inspection activities.',
      check:'Use the depot register for the inspection result. The 90-second scene illustrates movement only.',
    },
  },
  'EX-LANTERN-01': {
    name:'Lantern Basin joint muster',domain:'multi-domain',
    objective:'Both support teams reach Lantern Hall by 09:40.',
    training:{
      area:'Lantern Basin',inspect:'Find the Luma and Vale support sections, Glass Yard, the square and Lantern Hall.',
      compare:'Watch Story A and Story B. At 12 seconds, note the forecast. Check the reveal at 22 seconds.',
      check:'Compare Changed A and the two endings against the saved arrival times for both sections.',
    },
  },
  'EX-TRAIL-01': {
    name:'Granite motor pool',domain:'land',
    objective:'Verify Army training vehicles for the workshop handover.',
    change:'A missing service tag closes the spare inspection bay.',
    training:collection('Granite Army training park','Compare vehicle checklists with workshop tags.',
      'Parallel Army workshop inspections',46,106,'Check the replacement tag and the signed workshop shift register.'),
  },
  'EX-BRIDGE-01': {
    name:'Willow engineer school',domain:'land',
    objective:'Complete the Army engineer school bridge safety review.',
    change:'Standing water closes the practice ramp.',
    training:collection('Willow engineer training ground','Review the pier and deck inspection sheets.',
      'Concurrent engineer safety checks',48,121,'Check the ramp report and the safety review at the school control desk.'),
  },
  'EX-LIFT-01': {
    name:'Summit aviation support',domain:'air',
    objective:'Hand over inspected aircrew safety kits at the training pad.',
    change:'Cloud covers the reserve training pad.',
    training:collection('Summit aviation training valley','Match kit serials to the aircrew register.',
      'Split aircrew kit inspection',49,115,'Check the training pad receipt and the final safety kit handover.'),
  },
  'EX-RUNWAY-01': {
    name:'Kestrel airbase readiness',domain:'air',
    objective:'Verify the airbase training runway maintenance record.',
    change:'A loose light cover closes the service lane.',
    training:collection('Kestrel military airfield','Reconcile lighting and surface inspection logs.',
      'Separate airbase inspection shifts',47,130,'Check the lamp test and surface records against the engineering handover.'),
  },
  'EX-REEF-01': {
    name:'Shoal naval school',domain:'maritime',
    objective:'Confirm naval training launch readiness at the school pier.',
    change:'Spray closes the cadet berth.',
    training:collection('Shoal naval training basin','Check launch and safety equipment logs.',
      'Parallel naval school inspections',50,125,'Check the buoyancy aid dates and the instructor handover at the pier.'),
  },
  'EX-DOCK-01': {
    name:'Tern naval dockyard',domain:'maritime',
    objective:'Accept inspected maintenance stores at the naval dockyard.',
    change:'A damaged fender closes the secondary berth.',
    training:collection('Tern navy maintenance yard','Match sling certificates to received workshop stores.',
      'Separate dockyard inspection teams',51,154,'Reconcile the naval transport receipt with the inventory office handover.'),
  },
  'EX-DEPOT-01': {
    name:'Cedar defence stores',domain:'logistics',
    objective:'Verify temperature-controlled defence spares at depot handover.',
    change:'The reserve cooling cabinet loses power.',
    training:collection('Cedar defence supply park','Compare seal and temperature records.',
      'Independent spares and seal checks',45,100,'Check the sealed container receipts against the signed temperature register.'),
  },
  'EX-FLOOD-01': {
    name:'Alder pump readiness',domain:'equipment',
    objective:'Verify the Army training base pump sets after a flood drill.',
    change:'Water reaches the reserve pump bench.',
    training:collection('Alder Army training grounds','Compare pump identifiers against drying and test logs.',
      'Parallel pump and drying checks',52,162,'Verify that the service record matches the pump set on the drill register.'),
  },
  'EX-FIRE-01': {
    name:'Juniper fire readiness',domain:'equipment',
    objective:'Check military airfield fire equipment before crew handover.',
    change:'A failed hose check closes the reserve equipment bay.',
    training:collection('Juniper military fire school','Check the crew register and equipment inspection dates.',
      'Parallel equipment inspection crews',53,144,'Check cylinder dates and hose service records against the duty crew handover.'),
  },
  'EX-ISLAND-01': {
    name:'Coral joint handover',domain:'multi-domain',
    objective:'Reconcile the joint air, land and naval training equipment registers.',
    change:'A squall pauses the reserve landing inspection.',
    training:collection('Coral joint training station','Reconcile training kit counts across all three desks.',
      'Joint inventory review team',55,163,'Compare the three service registers with the joint handover record.'),
  },
};

// This gallery describes the public, bundled illustrations. Exercise names
// and uploaded package data are never used to construct an image URL.
export const sceneGallery = [
  ...Object.entries(readiness).map(([code,brief])=>({
    code,name:brief.name,domain:domains[brief.domain],src:'/exercise-photos/'+code+'.jpg',
    source:code==='EX-LANTERN-01'?'Coral island model · Joint training reference':
      code==='EX-NORTH-01'?'Winter Stores service park · Garrison reference':brief.training.area,
  })),
  {code:'Reference',name:'Winter Stores',domain:domains.logistics,
    src:'/exercise-photos/reference.jpg',source:'Service vehicle and stores'},
];

export interface Profile {
  illustration: Illustration;
  domain: Domain;
  objective: string;
  change?: string;
  training?: Training;
  historical?: boolean;
  unavailable?: boolean;
}

// Match the creator's terrain to an existing local training scene. Authored
// names, codes and free text must never become paths or select a bundled guide.
const terrain:Record<StoredBrief['domain'], Illustration> = {
  land:'EX-TRAIL-01', air:'EX-LIFT-01', maritime:'EX-REEF-01', logistics:'EX-DEPOT-01',
  equipment:'EX-FLOOD-01', multi:'EX-ISLAND-01', emergency:'EX-FLOOD-01',
};

export function profile(row: Pick<Exercise, 'code'|'name'|'package_version'|'brief'|'brief_unavailable'>): Profile {
  const authored = row.brief;
  if (row.brief_unavailable) {
    return {illustration:'other',domain:'other',unavailable:true,
      objective:'The saved exercise brief could not be verified. Check the installed package.'};
  }
  if (authored && /^EX-AI-[A-Z0-9]{8}$/.test(row.code) && authored.title===row.name &&
      Object.hasOwn(terrain,authored.domain) && ['1.0.0','1.1.0','1.2.0'].includes(row.package_version)) {
    return {
      illustration:terrain[authored.domain], domain:authored.domain==='multi' ? 'multi-domain' : authored.domain,
      objective:authored.objective, historical:row.package_version==='1.0.0',
      training:{
        authored,area:authored.places.join(' · '),inspect:authored.instructions,
        compare:'Compare Current plan with Additional staff under the same limit of '+authored.staff_limit+' concurrent staff.',
        check:'Check the completion reports for each activity against the approved projection and the '+authored.deadline_minutes+'-minute deadline.',
      },
    };
  }
  // A replacement or custom import may reuse a code. Do not give operators
  // the original package's objective or event schedule after it changes.
  if (Object.hasOwn(historical, row.code)) {
    const code = row.code as Code;
    const current=readiness[code];
    if(row.package_version==='1.1.0' && row.name===current.name) {
      const {domain,objective,change,training}=current;
      return {illustration:code,domain,objective,change,training};
    }
    const brief: Brief = historical[code];
    if (row.name === brief.name && (brief.versions ?? ['1.0.0']).includes(row.package_version)) {
      return {illustration: code, domain: brief.domain, objective: brief.objective, change: brief.change,historical:true};
    }
  }
  return {illustration:'other', domain:'other', objective:'Review this package’s reports and available views in the digital twin.'};
}

export function searchTerms(text: string) {
  return text.toLowerCase().split(/[\s\-–—_]+/).filter(Boolean);
}

export function directoryEntry(row: DirectoryRow, role: string | undefined) {
  const brief = profile(row);
  const training=brief.training;
  const authored=training?.authored;
  const search = searchTerms([row.code, row.name, domains[brief.domain], row.status, role,
    brief.objective, brief.change, row.package_version,
    training && !brief.historical ? 'fictional defence military readiness training' : '',training?.area,training?.inspect,
    authored && 'AI assisted authored',authored?.description,authored?.weather,authored?.supplies,
    authored?.combat && '3D combat battle practice',authored?.combat?.name,authored?.combat?.setting,
    authored?.combat?.blue.join(' '),authored?.combat?.red.join(' '),
    authored?.activities.join(' '),authored?.events.join(' '),
    training?.compare,training?.check,brief.historical?'historical':''].join(' ')).join(' ');
  return {row, role, brief, search};
}

export function matches(entry: ReturnType<typeof directoryEntry>, words: string[], domain: string, status: string) {
  return (!domain || entry.brief.domain === domain) && (!status || entry.row.status === status) &&
    words.every(word => entry.search.includes(word));
}
