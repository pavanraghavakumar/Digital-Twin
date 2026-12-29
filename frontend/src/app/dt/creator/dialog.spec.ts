import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/session';
import { CreatorDialogComponent } from './dialog';
import { exerciseDraft as draft, practiceDraft as game } from './draft.fixture';

const url='/api/v1/dt/creator';
const local='Qwen · offline CPU',remote='DeepSeek Flash · external API';
const team={id:'source',generation:'team-v1',code:'EX-ONE',name:'Existing team'};
const status={data_origin:'synthetic',provider:local,ready:true,can_save:true,scopes:[team],
  deepseek_available:false,key_management_enabled:false};
const preview={data_origin:'synthetic',token:'review',sha256:'1'.repeat(64),code:'EX-AI-5A24F207',max_staff_min:180,assignments:[
  {username:'planner',role:'DT_PLANNER'},{username:'owner',role:'DT_DECISION_OWNER'},
  {username:'reviewer',role:'DT_REVIEWER'},{username:'feed',role:'INGEST_SERVICE'},
]};
const saved={data_origin:'synthetic',id:'new',generation:'new-v1',name:draft.title,code:preview.code,can_open:false};

function screen(overrides:Partial<typeof status>={},admin=true){
  const dialog={disableClose:false,close:vi.fn()};
  const auth={allowed:(p:string)=>p==='dt.exercise.manage' || p==='core.role.manage' && admin,store:{revision:1}};
  TestBed.configureTestingModule({providers:[
    provideHttpClient(),provideHttpClientTesting(),
    {provide:AuthService,useValue:auth},{provide:MatDialogRef,useValue:dialog},
  ]});
  const fixture=TestBed.createComponent(CreatorDialogComponent);
  const component=fixture.componentInstance;
  const http=TestBed.inject(HttpTestingController);
  if(admin)http.expectOne(url).flush({...status,...overrides});
  fixture.detectChanges();
  const host=fixture.nativeElement as HTMLElement;
  const field=(selector:string)=>host.querySelector<HTMLInputElement>(selector)!;
  const button=(name:string)=>[...host.querySelectorAll('button')].find(b=>
    (b.getAttribute('aria-label') || b.textContent.trim())===name)!;
  const click=(name:string)=>{button(name).click();fixture.detectChanges();};
  const fill=(selector:string,value:string)=>{
    const el=field(selector);
    el.value=value;
    el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));
    fixture.detectChanges();
  };
  const post=(path:string)=>{
    const req=http.expectOne({method:'POST',url:url+'/'+path});
    expect(req.request.headers.get('Idempotency-Key')).toBeTruthy();
    return req;
  };
  const generate=(provider=local)=>{
    click('Generate exercise');
    const request=post('generate');
    expect(request.request.body).toEqual({description:draft.description,section:'all',external_consent:provider===remote});
    request.flush({provider,draft,data_origin:'synthetic'});
    fixture.detectChanges();
  };
  const validate=()=>{
    click('Validate exercise');
    const request=post('validate');
    expect(request.request.body.scope_id).toBe(team.id);
    expect(request.request.body.generation).toBe(team.generation);
    request.flush(preview);
    fixture.detectChanges();
  };
  const check=()=>{
    field(component.step()==='confirm'?'.approval input[type=checkbox]':'#share').click();
    fixture.detectChanges();
  };
  return {auth,component,dialog,fixture,http,host,field,button,click,fill,post,generate,validate,check};
}

describe('Exercise creator',()=>{
  it('automatically includes combat and respects a negative prompt before external consent',()=>{
    const {fill,field,click,check,button,fixture,post,http,host}=screen({deepseek_available:true});
    click('Use Army example');
    expect(field('#brief').value).toContain('3D combat');
    expect(host.textContent).toContain('3D combat included');
    expect(host.querySelector('input[type=checkbox]')).toBeNull();
    fill('#creator-provider','deepseek');
    check();
    expect(button('Generate exercise').disabled).toBe(false);
    expect(host.textContent).toContain('two requests');
    fill('#brief','Fictional Army handover without a battle scenario.');
    expect(host.textContent).not.toContain('3D combat included');
    expect(field('#share').checked).toBe(false);
    expect(button('Generate exercise').disabled).toBe(true);
    fill('#creator-provider','local');
    click('Generate exercise');
    const req=post('generate');
    expect(req.request.body.include_combat).toBeUndefined();
    req.flush({provider:local,draft,data_origin:'synthetic'});
    fixture.detectChanges();
    expect(field('#draft-title').value).toBe(draft.title);
    expect(field('#draft-combat')).toBeNull();
    http.verify();
  });

  it('accepts short game descriptions without a service and keeps all civilian and readiness checks',()=>{
    const {fill,field,click,button,fixture,post,http,host}=screen();
    fill('#brief','Prepare all supplies within 60 minutes.');
    expect(button('Generate exercise').disabled).toBe(true);
    fill('#brief','Create a fictional tank battle at a shopping mall.');
    expect(button('Generate exercise').disabled).toBe(true);
    expect(host.textContent).not.toContain('3D combat included');
    fill('#brief','A fictional tank battle in a valley.');
    expect(host.textContent).toContain('3D combat included');
    expect(button('Generate exercise').disabled).toBe(false);
    click('Generate exercise');
    const generation=post('generate');
    expect(generation.request.body.include_combat).toBe(true);
    generation.flush({provider:local,draft:{...draft,combat:game},data_origin:'synthetic'});
    fixture.detectChanges();
    expect(field('#draft-combat').value).toBe(game.name);
    click('Readiness');
    fill('#draft-description','A tank battle with no service named.');
    expect(field('#draft-description').getAttribute('aria-invalid')).toBe('true');
    click('Edit description');
    fill('#brief','Army supply check. No combat.');
    expect(host.textContent).not.toContain('3D combat included');
    expect(button('Regenerate all').disabled).toBe(false);
    click('Return to draft');
    expect(field('#draft-title').value).toBe(draft.title);
    click('3D combat');
    expect(field('#draft-combat').value).toBe(game.name);
    http.verify();
  });

  it('keeps user edits across combat-only regeneration, undo, validation and explicit publication',()=>{
    const {fill,field,click,post,fixture,http,button,host,check}=screen();
    const description='Add 3D combat to a fictional Army inspection drill.';
    fill('#brief',description);
    click('Generate exercise');
    const req=post('generate');
    expect(req.request.body).toEqual({description,section:'all',external_consent:false,include_combat:true});
    req.flush({provider:local,draft:{...draft,combat:game},data_origin:'synthetic'});
    fixture.detectChanges();
    expect(field('#draft-combat').value).toBe(game.name);
    fill('#team',team.id);
    fill('#combat-phase-1',game.chapters[0]);
    expect(button('Validate exercise').disabled).toBe(true);
    click('Readiness');
    fill('#draft-title','Reviewed drill');
    click('Review field errors');
    expect(field('#combat-phase-1').getAttribute('aria-invalid')).toBe('true');
    fill('#combat-phase-1','Heading uphill');
    fill('#combat-light','Night');
    fill('#combat-seconds','88');
    fill('#combat-key','rover');
    fill('#combat-bonus','4');
    click('Add Red unit');
    fill('#combat-red-3','helicopter');
    const edited={...game,light:'Night',seconds:88,key:'rover',bonus:4,red:[...game.red,'helicopter'],
      chapters:[game.chapters[0],'Heading uphill',game.chapters[2],game.chapters[3]]};
    const current={...draft,combat:edited,title:'Reviewed drill'};
    click('Regenerate 3D combat');
    const replacement=post('generate');
    expect(replacement.request.body).toEqual({description,section:'combat',external_consent:false,include_combat:true,current});
    replacement.flush({provider:local,draft:{...draft,combat:{...game,name:'Second version'}},data_origin:'synthetic'});
    fixture.detectChanges();
    expect(field('#draft-combat').value).toBe('Second version');
    click('Readiness');
    expect(field('#draft-title').value).toBe(current.title);
    click('Undo');
    click('3D combat');
    expect(field('#combat-phase-1').value).toBe('Heading uphill');
    click('Validate exercise');
    const review=post('validate');
    expect(review.request.body.draft).toEqual(current);
    review.flush(preview);
    fixture.detectChanges();
    expect(host.textContent).toContain('Heading uphill');
    expect(host.textContent).toContain('+4 per active Blue armoured car');
    expect(button('Save exercise').disabled).toBe(true);
    check();
    click('Save exercise');
    const save=post('save');
    expect(save.request.body.draft).toEqual(current);
    save.flush({...saved,name:current.title});
    fixture.detectChanges();
    expect(host.textContent).toContain(game.name);
    http.verify();
  });

  it('requires manual replacement of incompatible teams when switching domains',()=>{
    const {field,fill,click,fixture,http,post,button}=screen();
    fill('#brief','Army combat game');
    click('Generate exercise');
    post('generate').flush({provider:local,draft:{...draft,combat:game},data_origin:'synthetic'});
    fixture.detectChanges();
    fill('#team',team.id);
    fill('#combat-setting','reef');
    expect(field('#combat-blue-0').getAttribute('aria-invalid')).toBe('true');
    expect(button('Validate exercise').disabled).toBe(true);
    click('Remove Blue unit 3');
    click('Remove Red unit 3');
    fill('#combat-blue-0','cutter');
    fill('#combat-blue-1','frigate');
    fill('#combat-red-0','frigate');
    fill('#combat-red-1','frigate');
    expect(field('#combat-key').getAttribute('aria-invalid')).toBe('true');
    fill('#combat-key','cutter');
    expect(button('Validate exercise').disabled).toBe(false);
    http.verify();
  });

  it('keeps ordinary planners out without loading provider details',()=>{
    const {http,dialog}=screen({},false);
    expect(dialog.close).toHaveBeenCalledOnce();
    http.verify();
  });

  it('preserves the prompt and recovers from a stale provider state without sending data',()=>{
    const {fill,button,click,http,fixture,field}=screen({ready:false});
    fill('#brief',draft.description);
    expect(button('Generate exercise').disabled).toBe(true);
    click('Check provider again');
    http.expectOne(url).flush(status);
    fixture.detectChanges();
    expect(field('#brief').value).toBe(draft.description);
    expect(button('Generate exercise').disabled).toBe(false);
    http.verify();
  });

  it('shows the full objective in a wrapping editor and includes manual edits in validation',()=>{
    const {fill,field,generate,click,post,http}=screen();
    fill('#brief',draft.description);
    generate();
    const objective=field('#draft-objective');
    expect(objective.tagName).toBe('TEXTAREA');
    expect(objective.maxLength).toBe(150);
    expect(objective.value).toBe(draft.objective);
    const goal='Check all depot supplies within 60 minutes, with three teams sharing four vehicles and a ten-minute inspection delay.';
    fill('#draft-objective',goal);
    fill('#team',team.id);
    click('Validate exercise');
    const req=post('validate');
    expect(req.request.body.draft.objective).toBe(goal);
    req.flush(preview);
    http.verify();
  });

  it('requests a single replacement, keeps other edits and supports undo',()=>{
    const {fill,generate,click,post,fixture,field,http}=screen();
    fill('#brief',draft.description);
    generate();
    fill('#draft-title','Edited by hand');
    click('Regenerate events');
    const req=post('generate');
    expect(req.request.body).toEqual({description:draft.description,section:'events',external_consent:false,
      current:{...draft,title:'Edited by hand'}});
    req.flush({provider:local,draft:{...draft,events:['Changed','Second change']},data_origin:'synthetic'});
    fixture.detectChanges();
    expect(field('#draft-title').value).toBe('Edited by hand');
    expect(field('#draft-events-0').value).toBe('Changed');
    click('Undo');
    expect(field('#draft-events-0').value).toBe(draft.events[0]);
    http.verify();
  });

  it('requires review and explicit confirmation, invalidates edits and retries the same save after response loss',()=>{
    const {fill,generate,validate,check,button,click,component,post,fixture,http,host,dialog}=screen();
    fill('#brief',draft.description);
    generate();
    expect(button('Validate exercise').disabled).toBe(true);
    fill('#team',team.id);
    validate();
    expect(host.textContent).toContain('Exercise feed service');
    expect(host.textContent).toContain('180 staff-minutes');
    expect(button('Save exercise').disabled).toBe(true);
    component.save();
    http.expectNone(url+'/save');
    check();
    click('Back to editing');
    expect(component.review()).toBeNull();
    fill('#draft-title','Edited');
    validate();
    expect(button('Save exercise').disabled).toBe(true);
    check();
    click('Save exercise');
    expect(dialog.disableClose).toBe(true);
    const save=post('save');
    expect(save.request.body).toEqual({
      draft:{...draft,title:'Edited'},scope_id:team.id,generation:team.generation,confirmed:true,
      token:preview.token,code:preview.code,
    });
    save.error(new ProgressEvent('error'));
    fixture.detectChanges();
    click('Save exercise');
    const retry=post('save');
    expect(retry.request.headers.get('Idempotency-Key')).toBe(save.request.headers.get('Idempotency-Key'));
    retry.flush({...saved,name:'Edited'});
    fixture.detectChanges();
    expect(host.textContent).toContain('Assigned planners');
    expect(host.textContent).toContain(preview.code);
    expect(host.querySelector('a.cta')).toBeNull();
    http.verify();
  });

  it('requires a fresh approval when a team changes and only links to a verified new generation',()=>{
    const {fill,generate,validate,check,click,post,fixture,http,component,host}=screen();
    fill('#brief',draft.description);
    generate();
    fill('#team',team.id);
    validate();
    check();
    click('Save exercise');
    post('save').flush({code:'PREVIEW_CHANGED'},{status:409,statusText:'Expired'});
    fixture.detectChanges();
    expect(component.confirmed()).toBe(false);
    expect(component.review()).toBeNull();
    validate();
    check();
    click('Save exercise');
    post('save').flush({...saved,can_open:true});
    fixture.detectChanges();
    expect(host.querySelector('a.cta')?.getAttribute('href')).toBe('/dt/exercises/new/twin?generation=new-v1');
    http.verify();
  });

  it('defaults to local and requires one explicit consent for each external request, including regeneration',()=>{
    const {fill,field,button,click,check,generate,http,post,fixture,host}=screen({deepseek_available:true});
    expect(field('#creator-provider').value).toBe('local');
    fill('#brief',draft.description);
    fill('#creator-provider','deepseek');
    expect(button('Generate exercise').disabled).toBe(true);
    http.verify();
    check();
    generate(remote);
    expect(field('#share').checked).toBe(false);
    expect(button('Regenerate events').disabled).toBe(true);
    check();
    fill('#draft-title','Changed after approval');
    expect(field('#share').checked).toBe(false);
    check();
    click('Regenerate events');
    const request=post('generate');
    expect(request.request.body.external_consent).toBe(true);
    expect(request.request.body.section).toBe('events');
    request.flush({provider:remote,draft,data_origin:'synthetic'});
    fixture.detectChanges();
    fill('#creator-provider','local');
    expect(host.querySelector('.summary')?.textContent).toContain(remote);
    expect(field('#share')).toBeNull();
    http.verify();
  });

  it('still requires consent when configured for DeepSeek alone',()=>{
    const {fill,field,button,http}=screen({provider:remote,deepseek_available:true});
    fill('#brief',draft.description);
    expect(field('#creator-provider')).toBeNull();
    expect(field('#share').checked).toBe(false);
    expect(button('Generate exercise').disabled).toBe(true);
    expect(button('Configure DeepSeek')).toBeUndefined();
    http.verify();
  });

  it('keeps the password out of the draft and error reporting and never switches providers on configuration',()=>{
    const {fill,field,click,post,fixture,http,host}=screen({key_management_enabled:true});
    const placeholder='dummy-value-for-unit-tests';
    click('Configure DeepSeek');
    expect(field('#provider-key').type).toBe('password');
    fill('#provider-key',placeholder);
    click('Save key');
    expect(field('#provider-key').value).toBe('');
    const save=post('provider');
    expect(save.request.body).toEqual({action:'save',api_key:placeholder});
    save.flush({...status,key_management_enabled:true,deepseek_available:true});
    fixture.detectChanges();
    expect(field('#creator-provider').value).toBe('local');
    fill('#provider-key',placeholder);
    click('Replace key');
    post('provider').flush({errors:[{field:'api_key',message:placeholder}]},{status:422,statusText:'Invalid'});
    fixture.detectChanges();
    expect(host.textContent).not.toContain(placeholder);
    expect(field('#provider-key').value).toBe('');
    click('Remove key');
    http.expectNone(url+'/provider');
    click('Confirm removal');
    const remove=post('provider');
    expect(remove.request.body).toEqual({action:'remove'});
    remove.flush({...status,key_management_enabled:true});
    fixture.detectChanges();
    expect(host.textContent).toContain('DeepSeek key removed.');
    http.verify();
  });
});
