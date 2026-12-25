import { Component, input } from '@angular/core';
import type { Health } from '../core/openapi';

@Component({
  selector: 'app-service-map',
  template: `
    <div class="diagram">
      <svg class="links" viewBox="0 0 800 260" preserveAspectRatio="none" aria-hidden="true">
        <path d="M105 130H390 M390 130V65Q390 58 400 58H645 M390 130V199Q390 206 400 206H645"/>
        <path class="current" d="M105 130H390 M390 130V65Q390 58 400 58H645 M390 130V199Q390 206 400 206H645"/>
      </svg>
      <div class="node upstream" [class.warning]="health().feed !== 'running'">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2"/>
          <path d="M8 8a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/></svg>
        <div><b>Data feed</b><span>{{ health().feed }}</span></div>
      </div>
      <div class="node hub">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10"/></svg>
        <div><b>Local API</b><span>Connected</span></div>
      </div>
      <div class="node db" [class.warning]="health().database !== 'ok'">
        <svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="5" rx="8" ry="3"/>
          <path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/></svg>
        <div><b>Database</b><span>{{ health().database === 'ok' ? 'Ready' : 'Unavailable' }}</span></div>
      </div>
      <div class="node worker" [class.warning]="health().worker !== 'running'">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3m-6 14v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/></svg>
        <div><b>Worker</b><span>{{ health().worker }}</span></div>
      </div>
    </div>`,
})
export class ServiceMapComponent { readonly health = input.required<Health>(); }
