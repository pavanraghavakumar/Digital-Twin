import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { AuditPageComponent } from './audit';

function audit(){
  TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting()]});
  const fixture=TestBed.createComponent(AuditPageComponent);
  const page=fixture.componentInstance;
  const http=TestBed.inject(HttpTestingController);
  const root:HTMLElement=fixture.nativeElement;
  const request=()=>http.expectOne(r=>r.url==='/api/v1/admin/audit' && r.method==='GET');
  const respond=(req=request())=>{
    req.flush({items:[],total:0,next_cursor:null,data_origin:'synthetic'});
    fixture.detectChanges();
    http.verify();
  };
  respond();
  return {page,root,http,request,respond,render:()=>fixture.detectChanges()};
}

describe('audit filters',()=>{
  it('keeps exact extra filters when collapsed, indicates their count and clears every field',()=>{
    const {page,root,render,request,respond}=audit();
    const more=root.querySelector<HTMLButtonElement>('.extra-toggle')!;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    more.click();
    render();
    expect(root.querySelector<HTMLElement>('#audit-extra')!.hidden).toBe(false);
    page.search.patchValue({actor_user_id:'user',operation_id:'  op-1  ',object_type:'role_assignment'});
    more.click();
    render();
    expect(more.textContent).toContain('2');
    page.find();
    const req=request();
    expect(req.request.params.get('actor_user_id')).toBe('user');
    expect(req.request.params.get('operation_id')).toBe('op-1');
    expect(req.request.params.get('object_type')).toBe('role_assignment');
    respond(req);
    page.clear();
    const cleared=request();
    expect(cleared.request.params.keys()).toHaveLength(0);
    respond(cleared);
    expect(page.extraCount()).toBe(0);
  });
  it('opens invalid hidden controls before submitting, preserving local-time boundaries',()=>{
    const {page,render,root,http,request,respond}=audit();
    const early='2026-12-01T10:15',late='2026-12-01T10:44';
    page.search.patchValue({from_at:late,to_at:early});
    page.find();
    render();
    expect(root.querySelector<HTMLElement>('#audit-extra')!.hidden).toBe(false);
    expect(page.search.controls.to_at.hasError('range')).toBe(true);
    http.verify();
    page.search.patchValue({from_at:early,to_at:late});
    page.find();
    const valid=request();
    expect(valid.request.params.get('from_at')).toBe(new Date(early).toISOString());
    expect(valid.request.params.get('to_at')).toBe(new Date(late).toISOString());
    respond(valid);
  });
});
