import { Component, input } from '@angular/core';
import { IconComponent, type IconName } from '../../shared/icon';

export interface PlanTotal {
  label:string;
  count:number;
  icon:IconName;
  tone?:'green'|'amber'|'violet';
}

/** Read-only counts from the same authorised snapshot as the list below. */
@Component({
  selector:'app-plan-totals',
  imports:[IconComponent],
  template:`
    <dl>
      @for(item of items();track item.label){
        <div [attr.data-tone]="item.tone">
          <dt><app-icon [name]="item.icon"/>{{item.label}}</dt>
          <dd>{{item.count}}</dd>
        </div>
      }
    </dl>`,
  styles:`
    :host {display:block;container-type:inline-size;min-width:0}
    dl {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(172px,100%),1fr));gap:10px;margin:0 0 16px}
    div {display:grid;position:relative;min-width:0;
      align-content:center;border:1px solid var(--line);border-radius:13px;background:var(--surface);
      box-shadow:var(--panel-shadow);padding:14px 16px 14px 70px;--accent:#135ea5;--tint:#e5f1ff}
    div[data-tone=green] {--accent:#046957;--tint:#dff6ef}
    div[data-tone=violet] {--accent:#6541b2;--tint:#f0ebff}
    div[data-tone=amber] {--accent:#99460c;--tint:#fff0d9}
    dt {color:var(--muted);font-size:14px;font-weight:550}
    app-icon {position:absolute;top:50%;left:16px;transform:translateY(-50%);width:42px;height:42px;
      border-radius:12px;--icon-size:22px;background:var(--tint);color:var(--accent)}
    dd {margin:0;font-size:26px;font-weight:650;line-height:1.2;font-variant-numeric:tabular-nums}
    @container (max-width:720px) {
      dl {grid-template-columns:repeat(2,minmax(0,1fr))}
      div {padding:10px 10px 10px 54px}
      dd {font-size:22px}
      app-icon {left:12px;width:32px;height:32px;--icon-size:18px;border-radius:9px}
      dt {font-size:13px}
    }
    @container (max-width:416px) {
      div {padding:10px;align-content:space-between;gap:6px}
      app-icon {inset:auto 10px 10px auto;transform:none;width:27px;height:27px;--icon-size:16px}
      dd {padding-right:30px}
    }
  `,
})
export class PlanTotalsComponent {
  readonly items=input.required<readonly PlanTotal[]>();
}
