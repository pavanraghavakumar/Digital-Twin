import type { CombatBrief, Draft } from '../../core/openapi';

export const practiceDraft:CombatBrief={
  name:'Winter trials',setting:'snow',light:'Dusk',seconds:72,bonus:3,key:'tank',
  blue:['tank','tank','rover'],red:['tank','rover','rover'],
  chapters:['Depot gate','Ridge run','Snowfall','At the finish'],
};

export const exerciseDraft:Draft={
  title:'Island supplies',description:'Naval training crews deliver safety kits to two island piers.',
  objective:'Finish both deliveries in 80 minutes.',domain:'maritime',
  places:['Copper Bay','Reed Island'],teams:3,vehicles:2,supplies:'normal',weather:'Cloudy',
  events:['Rain arrives','A dock closes'],activities:['Load crates','Deliver supplies','Check receipts'],
  deadline_minutes:80,staff_limit:4,delay_minutes:10,instructions:'Compare the two schedules.',
};
