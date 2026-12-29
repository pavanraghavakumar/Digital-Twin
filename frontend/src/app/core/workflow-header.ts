import { Injectable, TemplateRef, signal } from '@angular/core';

// The routed exercise owns the template and its scoped services. The shell
// only needs to know where to show it, including on the live records route.
@Injectable({providedIn:'root'})
export class WorkflowHeader {
  readonly content=signal<TemplateRef<unknown>|null>(null);
  readonly brief=signal<TemplateRef<unknown>|null>(null);
}
