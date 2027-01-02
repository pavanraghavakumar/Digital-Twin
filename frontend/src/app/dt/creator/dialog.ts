import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Observable, Subscription } from 'rxjs';
import { Problem, ProblemHandler } from '../../core/api';
import type { CombatBrief, Draft, GetCreatorResponse, SaveExerciseDraftResponse } from '../../core/openapi';
import { AuthService } from '../../core/session';
import { IconComponent } from '../../shared/icon';
import { canCreateExercise } from './access';
import { DraftEditorComponent } from './editor';
import { Checked, Regeneration, Section, combatIssue, combatSection, displayValue, fields, groups, normalizeDraft, replaceSection, roleName, suggestsCombat, trainingIssue, validDraft } from './model';
import { PracticeEditorComponent } from './practice-editor';
import { battles, names } from '../encounters/battles';
import { CreatorService } from './service';

type Step='describe'|'edit'|'confirm'|'saved';
type Action='status'|'generate'|'validate'|'save'|'configure';
type Sources=Partial<Record<Section,string>>;

@Component({
  selector:'app-creator-dialog',imports:[MatDialogModule,IconComponent,DraftEditorComponent,PracticeEditorComponent],
  templateUrl:'./dialog.html',styleUrl:'./dialog.css',
})
export class CreatorDialogComponent {
  private readonly service=inject(CreatorService);
  private readonly auth=inject(AuthService);
  private readonly owner=this.auth.store.revision;
  private readonly dialog=inject(MatDialogRef<CreatorDialogComponent>);
  private readonly errors=inject(ProblemHandler);
  private readonly destroy=inject(DestroyRef);
  private readonly injector=inject(Injector);
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private active?:Subscription;
  private usedDescription='';
  private previousSources:Sources={};

  readonly groups=groups;
  readonly value=displayValue;
  readonly roleName=roleName;
  readonly steps=[['describe','Describe'],['edit','Preview & edit'],['confirm','Confirm'],['saved','Saved']];
  readonly step=signal<Step>('describe');
  readonly status=signal<GetCreatorResponse|null>(null);
  readonly provider=signal('');
  readonly sectionSources=signal<Sources>({});
  readonly regenerated=computed(()=>[...fields,combatSection].filter(field=>this.sectionSources()[field.key]));
  readonly remoteName='DeepSeek Flash · external API';
  private readonly configuredRemote=computed(()=>/deepseek|external api/i.test(this.status()?.provider??''));
  readonly remoteSelected=signal(false);
  readonly configured=computed(()=>this.status()?.deepseek_available===true);
  readonly choice=computed(()=>!this.configuredRemote() && (this.configured() || this.remoteSelected()));
  readonly external=computed(()=>this.configuredRemote() || (this.choice() && this.remoteSelected()));
  readonly activeProvider=computed(()=>this.external() ? this.remoteName : this.status()?.provider);
  readonly ready=computed(()=>this.choice() && this.remoteSelected() ? this.configured() : this.status()?.ready===true);
  readonly showConfig=signal(false);
  readonly removing=signal(false);
  readonly configNotice=signal('');
  readonly consent=signal(false);
  readonly description=signal('');
  readonly includeCombat=computed(()=>suggestsCombat(this.description()));
  readonly practiceOpen=signal(true);
  readonly combatSection=combatSection;
  readonly names=names;
  readonly reviewSetting=computed(()=>battles.find(b=>b.id===this.review()?.draft.combat?.setting));
  readonly draft=signal<Draft|null>(null);
  readonly previous=signal<Draft|null>(null);
  readonly teamId=signal('');
  readonly team=computed(()=>this.status()?.scopes.find(s=>s.id===this.teamId()));
  readonly review=signal<Checked|null>(null);
  readonly confirmed=signal(false);
  readonly saved=signal<SaveExerciseDraftResponse|null>(null);
  readonly planners=computed(()=>this.review()?.assignments.filter(a=>a.role==='DT_PLANNER').map(a=>a.username).join(', '));
  readonly ownerCreation=!this.auth.allowed('core.role.manage');
  readonly busy=signal<Action|null>(null);
  readonly notice=signal('');
  readonly problem=signal<Problem|null>(null);
  readonly valid=computed(()=>{
    const draft=this.draft();
    return !!draft && validDraft(draft);
  });
  // A short game request supplies its own context. Keep the stricter service
  // requirement for ordinary prompts and for the generated readiness brief.
  readonly scopeIssue=computed(()=>trainingIssue(this.description(),!this.includeCombat()));
  readonly canGenerate=computed(()=>{
    const length=this.description().trim().length;
    return this.ready() && !this.busy() && length>=5 && length<=4000 && !this.scopeIssue()
      && (!this.external() || this.consent());
  });
  readonly canValidate=computed(()=>!this.busy() && this.valid() && !!this.team() && !!this.status()?.can_save);
  readonly canSave=computed(()=>!this.busy() && !!this.review() && this.confirmed() && this.step()==='confirm');
  readonly twinUrl=computed(()=>{
    const result=this.saved();
    return result?.can_open ?
      '/dt/exercises/'+encodeURIComponent(result.id)+'/twin?generation='+encodeURIComponent(result.generation) : null;
  });

  constructor(){
    this.load();
  }

  load(){
    if(this.busy() || this.saved())return;
    this.invalidate();
    this.consent.set(false);
    this.showConfig.set(false);
    this.request('status',this.service.status(),info=>{
      this.status.set(info);
      if(!this.team())this.teamId.set('');
    });
  }

  chooseProvider(value:string){
    if(this.busy() || !this.choice() || (value==='deepseek' && !this.configured()))return;
    this.remoteSelected.set(value==='deepseek');
    this.showConfig.set(false);
    this.consent.set(false);
    this.problem.set(null);
  }

  toggleConfig(){
    this.showConfig.update(open=>!open);
    this.removing.set(false);
    this.configNotice.set('');
    if(this.showConfig())this.focus('#provider-key');
  }

  configure(input?:HTMLInputElement){
    // The secret lives only in this unbound control and its single local request.
    const value=input?.value.trim();
    if(input)input.value='';
    if(this.busy() || this.step()!=='describe' || !this.showConfig() || !this.status()?.key_management_enabled)return;
    if(!input && (!this.removing() || !this.configured()))return;
    if(input && !value){
      this.configNotice.set('Enter a DeepSeek API key.');
      input.focus();
      return;
    }
    const replacing=this.configured();
    this.configNotice.set('');
    this.removing.set(false);
    this.consent.set(false);
    this.request('configure',this.service.configure(value),info=>{
      this.status.set(info);
      this.configNotice.set(!input ? 'DeepSeek key removed.' : replacing ? 'DeepSeek key replaced.' : 'DeepSeek key saved.');
      this.focus('#config-notice');
    });
  }

  describe(value:string){
    this.description.set(value);
    this.consent.set(false);
    this.problem.set(null);
  }

  example(){
    if(this.busy() || this.description().trim())return;
    this.describe('Create a fictional Army readiness drill at two training depots with two teams, four trucks and limited supplies. Hand over winter kits within 60 minutes. Snow delays inspection by 10 minutes. Add a 72-second 3D combat game in a snowy valley at dusk. Blue has two tanks and a rover. Red has a tank and two rovers. Award 3 points for each active Blue tank.');
    this.focus('#brief');
  }

  generate(field?:Regeneration){
    const current=this.draft();
    if(!this.canGenerate() || this.saved() || (field && (!current || !this.valid())))return;
    if(this.step()!==(field ? 'edit' : 'describe'))return;
    const prompt=this.description().trim();
    const source=field && current ? normalizeDraft(current) : undefined;
    const request=this.service.generate(prompt,field?.key??'all',this.external() && this.consent(),source);
    this.showConfig.set(false);
    this.consent.set(false);
    this.request('generate',request,result=>{
      this.usedDescription=prompt;
      this.invalidate();
      if(field && current){
        this.previousSources=this.sectionSources();
        this.sectionSources.update(sources=>({...sources,[field.key]:result.provider}));
        this.previous.set(current);
        this.draft.set(replaceSection(current,result.draft,field.key));
        this.notice.set(field.label+' regenerated. All other fields are unchanged.');
        this.focus('#draft-'+field.key+('kind' in field && field.kind==='list'?'-0':''));
      }else{
        this.practiceOpen.set(!!result.draft.combat);
        this.provider.set(result.provider);
        this.sectionSources.set({});
        this.previous.set(null);
        this.draft.set(result.draft);
        this.move('edit');
      }
    });
  }

  stop(){
    if(this.busy()!=='generate')return;
    this.active?.unsubscribe();
    this.busy.set(null);
    this.notice.set('Stopped waiting. The model may still be finishing the request. Nothing was saved.');
  }

  edit(draft:Draft){
    if(this.busy() || this.step()!=='edit')return;
    this.invalidate();
    this.draft.set(draft);
    this.previous.set(null);
    this.problem.set(null);
    this.notice.set('');
    this.consent.set(false);
  }

  reviewErrors(){
    const game=this.draft()?.combat;
    this.practiceOpen.set(!!game && !!combatIssue(game));
    this.focus('[aria-invalid=true]');
  }

  editCombat(combat:CombatBrief){
    const draft=this.draft();
    if(draft?.combat)this.edit({...draft,combat});
  }

  unitLabels(units:CombatBrief['blue']){
    return units.map(unit=>names[unit]).join(' · ');
  }

  undo(){
    const previous=this.previous();
    if(previous && !this.busy()){
      this.edit(previous);
      this.sectionSources.set(this.previousSources);
    }
  }

  selectTeam(id:string){
    this.invalidate();
    this.teamId.set(id);
    this.problem.set(null);
  }

  back(){
    if(this.busy() || this.saved() || !this.draft())return;
    this.invalidate();
    this.description.set(this.usedDescription);
    this.move(this.step()==='edit' ? 'describe' : 'edit');
  }

  validate(){
    const draft=this.draft(),team=this.team();
    if(!draft || !team || !this.canValidate() || this.step()!=='edit')return;
    this.invalidate();
    this.request('validate',this.service.validate(normalizeDraft(draft),team),result=>{
      this.review.set(result);
      this.move('confirm');
    });
  }

  save(){
    const review=this.review();
    if(!review || !this.canSave())return;
    this.request('save',this.service.save(review),result=>{
      this.saved.set(result);
      this.move('saved');
    });
  }

  focus(selector:string){
    afterNextRender(()=>{
      const el=this.host.nativeElement.querySelector<HTMLElement>(selector);
      el?.focus({preventScroll:true});
      el?.scrollIntoView?.({block:'nearest'});
      if(selector==='#stage')this.host.nativeElement.querySelector('.body')?.scrollTo?.(0,0);
    },{injector:this.injector});
  }

  private move(step:Step){
    this.step.set(step);
    this.showConfig.set(false);
    this.problem.set(null);
    this.notice.set('');
    this.consent.set(false);
    this.focus('#stage');
  }

  private invalidate(){
    this.review.set(null);
    this.confirmed.set(false);
  }

  private authorized(){
    return this.owner===this.auth.store.revision && canCreateExercise(this.auth);
  }

  private request<T>(action:Action,request:Observable<T>,accept:(value:T)=>void){
    if(!this.authorized()){this.dialog.close();return;}
    this.problem.set(null);
    this.notice.set('');
    this.busy.set(action);
    this.dialog.disableClose=action==='save' || action==='configure';
    this.active=request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next:result=>{
        this.dialog.disableClose=false;
        this.busy.set(null);
        if(this.authorized())accept(result);
        else this.dialog.close();
      },
      error:(err:unknown)=>{
        this.dialog.disableClose=false;
        this.busy.set(null);
        if(!this.authorized()){this.dialog.close();return;}
        if(action==='configure'){
          this.problem.set({code:'PROVIDER_SETTINGS',fields:[],
            message:'Could not confirm the key change. Check the key format and local storage, then refresh the provider status.'});
          this.focus('[role="alert"]');
          return;
        }
        const problem=this.errors.explain(err);
        const status=err instanceof HttpErrorResponse ? err.status : 0;
        if(action==='status')this.status.set(null);
        if(action==='generate' && problem.code==='MODEL_UNAVAILABLE'){
          const optionalRemote=this.choice() && this.remoteSelected();
          this.status.update(info=>info && (optionalRemote ? {...info,deepseek_available:false} : {...info,ready:false}));
          problem.message='The AI model is unavailable. Check the provider and try again.';
        }else if(problem.code==='EXTERNAL_CONSENT_REQUIRED'){
          this.status.set(null);
          problem.message='The model provider changed. Check its status and review the sharing notice.';
        }else if(action==='save' && (status===409 || status===422)){
          this.invalidate();
          this.move('edit');
          problem.message='The preview changed or expired. Check your draft and team, then validate again.';
        }else if(action==='save' && (!status || status>=500)){
          problem.message='Save could not be confirmed. Retry Save exercise here to check the same request.';
        }else if(action==='generate' && !status){
          problem.message='Generation did not finish. Check the provider and try again. Your input is intact.';
        }
        this.problem.set(problem);
        this.focus('[role="alert"]');
      },
    });
  }
}
