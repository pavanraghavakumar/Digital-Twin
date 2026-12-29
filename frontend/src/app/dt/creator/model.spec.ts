import { describe, expect, it } from 'vitest';
import type { Draft } from '../../core/openapi';
import { exerciseDraft as draft, practiceDraft as game } from './draft.fixture';
import { fields, normalizeDraft, replaceSection, suggestsCombat, validDraft } from './model';

describe('AI draft editor',()=>{
  it('detects a game request and respects negation',()=>{
    for(const prompt of ['Army combat game','Navy battle','Air Force skirmish','Skirmishes','TANK BATTLE',
      'Two battles','Wargame','War game','War-games','Fictional dogfight','Two dogfights','A dog fight'])
      expect(suggestsCombat(prompt)).toBe(true);
    for(const prompt of ['Navy handover','Army non-combat','No 3D combat game','Air Force without a battle',
      'Army handover, no combat','Army inspection without combat','Not a battle','Avoid a skirmish',
      'Do not generate combat','Don’t add a dogfight','Navy handover. Skip war games.'])
      expect(suggestsCombat(prompt)).toBe(false);
  });

  it('validates generated practice fields without changing approved exercises or older drafts',()=>{
    expect(validDraft({...draft,combat:null})).toBe(true);
    expect(validDraft({...draft,combat:game})).toBe(true);
    const normalized=normalizeDraft({...draft,combat:{...game,name:'  Winter  trials ',chapters:[' Depot   gate ','Ridge run','Snowfall','At the finish']}});
    expect(normalized.combat).toEqual(game);
    for(const change of [
      {name:'Tourist festival'},{key:'fighter'},{seconds:97},{bonus:0},{setting:'reef'},
      {chapters:['First','Second',' first ','Finish']},{chapters:['Setup','Market','Civilian tour','Finish']},
      {blue:['tank','helicopter','helicopter']},{red:['transport','helicopter']},
      {blue:['tank']},{red:['tank','rover','rover','tank','tank','tank']},
    ])expect(validDraft({...draft,combat:{...game,...change}} as Draft)).toBe(false);
  });
  it('covers every field once and allows valid resource and scheduling limits',()=>{
    expect(fields.map(f=>f.key).sort()).toEqual(Object.keys(draft).sort());
    expect(validDraft({...draft,teams:1,vehicles:0,deadline_minutes:20,staff_limit:2,delay_minutes:1})).toBe(true);
    expect(validDraft({...draft,teams:15,vehicles:40,deadline_minutes:180,staff_limit:20,delay_minutes:60})).toBe(true);
  });

  it('blocks incomplete, duplicate, malformed and out-of-range data before preview',()=>{
    for(const change of [
      {title:' '},{objective:'x'.repeat(151)},{domain:'other'},{teams:16},{vehicles:NaN},{delay_minutes:1.5},
      {description:'Set up a consumer fair'},{domain:'emergency'},{events:['Military transport delayed','Civilian tour']},
      {objective:'Army training at a shopping mall'},
      {objective:'Navy replenishment of a cruise ship'},
      {objective:'Army transfer for a school bus'},
      {objective:'Air Force drill at a public hospital'},
      {staff_limit:1},{supplies:'more'},{events:['Rain']},{events:['Rain',' ']},{activities:['one','two']},
      {activities:['Prepare','  prepare  ','Finish']},{places:['White   Bay','white bay']},
      {places:['Café','Cafe\u0301']},{weather:['Invalid']},{description:null},{events:['Rain',' rain ']},
    ])expect(validDraft({...draft,...change} as Draft)).toBe(false);
  });

  it('normalizes like the preview contract and preserves unrelated edits during regeneration',()=>{
    const edited={...draft,title:'  My    scenario ',places:['Rain  Island','  Bay  ']};
    expect(normalizeDraft(edited)).toEqual({...draft,title:'My scenario',places:['Rain Island','Bay']});
    const events=['Rain stops','Dock reopens'];
    const regenerated=replaceSection(edited,{...draft,events,vehicles:15},'events');
    expect(regenerated).toEqual({...edited,events});
    expect(edited.title).toBe('  My    scenario ');
  });
});
