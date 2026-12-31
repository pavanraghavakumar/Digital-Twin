import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { IconComponent } from '../../shared/icon';
import { DomainChartComponent } from '../exercises/domain-chart';
import { availability, type Summary } from '../picture/service';

type AvailabilityData = Pick<Summary,'total'|'counts'>;
const colors={known_available:'#04816c',known_limited:'#b6690c',known_unavailable:'#c54049',unknown:'#65758c'};

// The service verifies every count and the total before publishing a summary.
// Only round text. Very small categories must not be labelled as zero or 100%.
function share(count:number,total:number) {
  const percent=count/total*100;
  if(count>0 && percent<.1)return '<0.1%';
  if(count<total && percent>99.9)return '>99.9%';
  return Math.round(percent*10)/10+'%';
}

export function availabilitySegments({total,counts}:AvailabilityData) {
  if(!total)return [];
  return availability.map(([key,label],index)=>{
    const count=counts[key]!;
    const percent=share(count,total);
    return {id:key,color:colors[key],label,count,index,percent,
      description:label+' · '+count+' of '+total+' · '+percent};
  });
}

@Component({
  selector:'app-availability-chart',
  imports:[IconComponent,DomainChartComponent],
  changeDetection:ChangeDetectionStrategy.OnPush,
  templateUrl:'./availability-chart.html',
  styleUrl:'./availability-chart.css',
})
export class AvailabilityChartComponent {
  readonly summary=input.required<AvailabilityData>();
  readonly segments=computed(()=>availabilitySegments(this.summary()));
  private readonly selected=signal<number|null>(null);
  readonly preview=signal<number|null>(null);
  readonly active=computed(()=>{
    const rows=this.segments(),index=this.selected();
    return index===null ? rows.find(row=>row.count>0) : rows[index];
  });
  readonly reading=computed(()=>this.segments()[this.preview() ?? -1] ?? this.active());

  point(id:string,select=false) {
    const part=this.segments().find(row=>row.id===id);
    if(select && part)this.inspect(part.index);
    else this.preview.set(part?.index ?? null);
  }

  inspect(index:number) {
    this.preview.set(null);
    this.selected.set(index);
  }

  step(direction:number) {
    const count=this.segments().length;
    if(count)this.inspect(((this.active()?.index ?? 0)+direction+count)%count);
  }

  key(event:KeyboardEvent) {
    if(event.altKey||event.ctrlKey||event.metaKey)return;
    switch(event.key) {
      case 'ArrowLeft':case 'ArrowUp':this.step(-1);break;
      case 'ArrowRight':case 'ArrowDown':this.step(1);break;
      case 'Home':this.inspect(0);break;
      case 'End':this.inspect(this.segments().length-1);break;
      default:return;
    }
    event.preventDefault();
  }
}
