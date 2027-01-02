/** Illustrations only. The simulation remains the source of timing and status. */
export type ActivityKind='prepare'|'inspect'|'service'|'transfer'|'review'|'report'|'brief'|'travel'|'progress';

export const activityLabels:Record<ActivityKind,string>={
  prepare:'Preparation',inspect:'Inspection',service:'Servicing',transfer:'Handover',
  review:'Checks and records',report:'Reporting',brief:'Briefing',travel:'Transport',progress:'Task progress',
};

// Older packages sometimes contain only a code. Several codes (FLY, SAIL,
// TRANSIT, etc.) actually refer to paperwork. Never infer travel from a code.
const legacy=new Map<string,ActivityKind>([
  ['INSPECT','inspect'],['EQUIP','prepare'],['SERVICE','service'],['REPORT','report'],
  ['HANDOVER','transfer'],['CHECK','inspect'],['VERIFY','review'],['REGISTER','review'],
  ['INTRO','brief'],['LUMA','brief'],['VALE','brief'],
]);
const paperwork=/\b(?:records?|registers?|logs?|logbooks?|reports?|sheets?|certificates?|dates?|receipts?|manifests?|schedules?|plans?|paperwork|identifiers?|serials?|inventor(?:y|ies)|checklists?|documents?|reporting)\b/;
const vehicles=/\b(?:vehicles?|trucks?|vans?|boats?|ships?|aircraft|convoys?|helicopters?|shuttles?|ferr(?:y|ies)|vessels?|transports?)\b/;
const cargo=/\b(?:cargo|supplies|kits?|equipment|crates?|spares|teams?|crews?|personnel|passengers?|fuel|loads?|containers?|goods)\b/;

function travels(text:string){
  if(/\b(?:on foot|by hand|manually|paper|approval|readiness|permit|request|inspection|status)\b/.test(text))return false;
  if(/^(?:drive|sail|fly|taxi|travel) (?:to|from|across|between|through)\b/.test(text))return true;
  const movement=/^(drive|sail|fly|taxi|travel|transport|deliver|move|relocate|dispatch|transfer) (.+)$/.exec(text);
  if(!movement)return false;
  const object=movement[2]!;
  // A transfer at a counter, e.g. passing over the fuel supply, is local.
  if(movement[1]==='transfer' && !/\b(?:to|from|between|across|by)\b/.test(object))return false;
  return vehicles.test(object)||cargo.test(object);
}

/** Use the primary action, not a vehicle mentioned in a later step. Unknown
 * wording gets a stationary progress indicator rather than a made-up route. */
export function activityKind(code:string,name?:string|null):ActivityKind{
  if(!name?.trim())return legacy.get(code.trim().toUpperCase())??'progress';
  const text=name.toLowerCase().trim().replace(/^(?:task|action|step)\s*\d+\s*[:.)-]\s*/,'')
    .replace(/[-_\s]+/g,' ').split(/ (?:and then|then|before|after) | and (?=(?:hand over|record|sign|report|document)\b)|[;,]/,1)[0]!;
  if(/^(?:do not|no|avoid|cancel|stop|hold|wait|pause|skip|defer)\b/.test(text))return 'progress';
  if(/^(?:record|report|document|file|log|sign|submit|write|list)\b/.test(text) ||
     /^(?:prepare|complete|update|deliver)\b.*\b(?:report|register|log|checklist|brief|summary)\b/.test(text))return 'report';
  if(/^(?:brief|muster|coordinate|assign|(?:gather|assemble) (?:the )?(?:teams?|crews?|personnel))\b|\b(?:briefing|muster)$/.test(text)
     || /^deliver\b.*\bbriefing\b/.test(text))return 'brief';
  if(/^(?:review|reconcile|match|compare|classify|audit|cross check)\b/.test(text))return 'review';
  if(/^(?:prepare|gather|organize|organise|stage|pack|equip|assemble|set up|arrange|sort)\b/.test(text))return 'prepare';
  if(/^(?:hand over|handover|receive|issue|load|unload|distribute|exchange)\b|\bhand ?over$/.test(text) ||
     /^(?:complete|confirm)\b.*\bhand ?over\b/.test(text))return 'transfer';
  if(paperwork.test(text))return 'review';
  if(/^(?:inspect|check|test|validate|verify|measure|examine|count|confirm)\b|\b(?:inspection|check|test)$/.test(text))return 'inspect';
  if(/^(?:service|maintain|repair|refuel|recharge|replace|clean|calibrate|overhaul|fix|dry)\b|\b(?:maintenance|service|repair)$/.test(text))return 'service';
  if(travels(text))return 'travel';
  if(/^transfer\b/.test(text))return 'transfer';
  return 'progress';
}
