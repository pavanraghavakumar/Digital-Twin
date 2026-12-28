import { Component, input, output } from '@angular/core';
import { IconComponent } from '../../shared/icon';
import { resizeRunPage, runPageSizes, type RunPage, type RunPageRequest } from './paging';

@Component({
  selector:'app-run-history-pager',
  imports:[IconComponent],
  styleUrl:'./history-pager.css',
  template:`
    @let p=state();
    <nav [attr.aria-label]="footer()?'Run history pages at bottom':'Run history pages'">
      <div class="limits">
        <span [attr.role]="footer()?null:'status'" aria-atomic="true">
          <strong>{{p.start+1}}–{{p.end}}</strong> of {{p.total}} runs
        </span>
        @if(!footer()){
          <label>Rows per page
            <select #size (change)="pageChange.emit(resize(p,+size.value))">
              @for(n of sizes;track n){<option [value]="n" [selected]="n===p.pageSize">{{n}}</option>}
            </select>
          </label>
        }
      </div>
      @if(p.pages>1){
        <div class="pages">
          <button type="button" class="jump" aria-label="First page" [disabled]="p.page===1" (click)="go(1)">
            <app-icon class="back" name="right"/><app-icon class="back" name="right"/>
          </button>
          <button type="button" aria-label="Previous page" [disabled]="p.page===1" (click)="go(p.page-1)">
            <app-icon class="back" name="right"/><span>Previous</span>
          </button>
          <div class="numbers">
            @for(n of p.numbers;track $index){
              @if(n===null){<span aria-hidden="true">…</span>}
              @else{
                <button type="button" [attr.aria-label]="'Page '+n" [attr.aria-current]="n===p.page?'page':null"
                  (click)="go(n)">{{n}}</button>
              }
            }
          </div>
          <span class="compact">Page {{p.page}} of {{p.pages}}</span>
          <button type="button" aria-label="Next page" [disabled]="p.page===p.pages" (click)="go(p.page+1)">
            <span>Next</span><app-icon name="right"/>
          </button>
          <button type="button" class="jump" aria-label="Last page" [disabled]="p.page===p.pages" (click)="go(p.pages)">
            <app-icon name="right"/><app-icon name="right"/>
          </button>
        </div>
      }
    </nav>`,
})
export class RunHistoryPagerComponent {
  readonly state=input.required<RunPage>();
  readonly footer=input(false);
  readonly pageChange=output<RunPageRequest>();
  readonly sizes=runPageSizes;
  readonly resize=resizeRunPage;
  go(page:number){
    const current=this.state();
    if(page!==current.page && page>=1 && page<=current.pages)this.pageChange.emit({page,pageSize:current.pageSize});
  }
}
