import type {IconName} from '../shared/icon';

interface Destination {
  path:string;
  label:string;
  group:string;
  icon:IconName;
  permission:string;
  view:string;
}

// The menu and route guards use the same permission for each destination.
export const platformDashboards = [
  {path:'dashboard',label:'Dashboard',group:'Workspace',icon:'overview',permission:'core.user.manage',view:'administration'},
  {path:'audit/dashboard',label:'Dashboard',group:'Workspace',icon:'overview',permission:'core.audit.read',view:'audit'},
] as const satisfies readonly Destination[];

export const managementPages = [
  {path:'role-assignments',label:'Role assignments',group:'Administration',icon:'grant',permission:'core.user.manage',view:'role-assignments'},
  {path:'account-readiness',label:'Account readiness',group:'Administration',icon:'active',permission:'core.user.manage',view:'account-readiness'},
  {path:'exercise-operations',label:'Exercise operations',group:'Administration',icon:'pulse',permission:'core.config.manage',view:'exercise-operations'},
] as const satisfies readonly Destination[];

export const auditPages = ([
  {path:'audit/activity',label:'Activity trends',icon:'pulse',view:'activity'},
  {path:'audit/authentication',label:'Authentication',icon:'lock',view:'authentication'},
  {path:'audit/access',label:'Access changes',icon:'grant',view:'access'},
  {path:'audit/exercises',label:'Exercise events',icon:'layers',view:'exercises'},
  {path:'audit/actors',label:'Actor activity',icon:'users',view:'actors'},
  {path:'audit/operations',label:'Operation trace',icon:'search',view:'operations'},
] as const).map(page=>({...page,group:'Audit',permission:'core.audit.read'})) satisfies Destination[];

export const accountPages = ([
  {path:'profile',label:'My profile',icon:'user',view:'profile'},
  {path:'access',label:'My access',icon:'key',view:'access'},
  {path:'security',label:'Session security',icon:'lock',view:'security'},
] as const).map(page=>({...page,group:'Account',permission:'signed-in'})) satisfies Destination[];
