import { PercentPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender,
  computed, inject, input, linkedSignal, signal, viewChildren } from '@angular/core';
import type { Stats } from '../../core/openapi';
import { DepthBarComponent } from '../../shared/depth-bar';

type Sample = {value:number;count:number};
type Series = {samples:Sample[];peak:number};

// The API returns one entry per observed integer. A partial or conflicting set
// cannot be plotted as percentages of the published total.
export function distribution(values:Stats['distribution'],total:number):Series|null {
  if(!Array.isArray(values) || !values.length || !Number.isSafeInteger(total) || values.length>total)return null;
  const samples:Sample[]=[];
  let sum=0,peak=0;
  for(const row of values){
    const value=row?.['value'],count=row?.['count'];
    if(typeof value!=='number' || !Number.isSafeInteger(value) || value<0 ||
       typeof count!=='number' || !Number.isSafeInteger(count) || count<1 ||
       sum+count>total || value<=(samples.at(-1)?.value ?? -1))return null;
    sum+=count;
    peak=Math.max(peak,count);
    samples.push({value,count});
  }
  return sum===total ? {samples,peak} : null;
}

// A common vertical scale across all pages. Keep each observed value as a
// separate category, even when adjacent times are many minutes apart.
export function projectDistribution({samples,peak}:Series,width:number,index:number) {
  const step=Math.ceil(peak/4), intervals=Math.ceil(peak/step), ceiling=intervals*step;
  const left=Math.min(width/3,Math.max(22,String(ceiling).length*8+9));
  const right=width-5;
  const size=Math.max(1,Math.min(12,Math.floor((right-left)/44)));
  const start=Math.floor(index/size)*size;
  const window=samples.slice(start,start+size);
  const band=(right-left)/window.length;
  const half=Math.min(22,band*.28), dx=Math.min(9,band*.18), dy=dx*.56;
  const base=141, y=(count:number)=>base-count/ceiling*112;
  const ticks=Array.from({length:intervals+1},(_,i)=>{
    const count=i*step, line=y(count);
    return {count,line,path:'M'+left+' '+line+' l'+dx+' '+(-dy)+' H'+right};
  });
  const floor=[[left,base],[left+dx,base-dy],[right,base-dy],[right-dx,base]].join(' ');
  const columns=window.map(({value,count},i)=>{
    const centre=left+band*(i+.5), x=centre-dx/2, a=x-half, b=x+half, top=y(count);
    return {
      index:start+i, value,count,centre,top, labelY:top-dy-6,
      front:[[a,base],[b,base],[b,top],[a,top]].join(' '),
      upper:[[a,top],[b,top],[b+dx,top-dy],[a+dx,top-dy]].join(' '),
      side:[[b,base],[b+dx,base-dy],[b+dx,top-dy],[b,top]].join(' '),
    };
  });
  return {ticks,columns,left,floor,size,start,end:start+window.length,selected:samples[index]!};
}

@Component({
  selector:'app-distribution',
  imports:[PercentPipe,DepthBarComponent],
  changeDetection:ChangeDetectionStrategy.OnPush,
  templateUrl:'./distribution.html',
  styleUrl:'./distribution.css',
})
export class DistributionComponent {
  readonly values=input.required<Stats['distribution']>();
  readonly total=input.required<number>();
  readonly unit=input.required<string>();
  readonly label=input.required<string>();
  readonly width=signal(0);
  private readonly visible=computed(()=>this.width()>0);
  readonly series=computed(()=>this.visible() ? distribution(this.values(),this.total()) : null);
  readonly selected=linkedSignal<Series|null,number>({
    source:this.series,
    computation:(series,previous)=>{
      // New results can insert a lower value before the one being inspected.
      const value=previous?.source?.samples[previous.value]?.value;
      return series && value!=null ? Math.max(0,series.samples.findIndex(row=>row.value===value)) : 0;
    },
  });
  readonly chart=computed(()=>{
    const data=this.series();
    return data ? projectDistribution(data,this.width(),this.selected()) : null;
  });
  private readonly injector=inject(Injector);
  private readonly targets=viewChildren<ElementRef<HTMLButtonElement>>('target');

  constructor(){
    const host=inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    if(typeof ResizeObserver==='undefined'){
      this.width.set(host.clientWidth || 240);
      return;
    }
    // Closed result disclosures have no layout. Render only visible columns,
    // and release them again when closed, including on very large studies.
    const observer=new ResizeObserver(([entry])=>this.width.set(Math.floor(entry?.contentRect.width ?? 0)));
    observer.observe(host);
    inject(DestroyRef).onDestroy(()=>observer.disconnect());
  }

  inspect(index:number){
    const chart=this.chart();
    if(chart && index>=chart.start && index<chart.end)this.selected.set(index);
  }

  move(event:KeyboardEvent,index:number){
    const chart=this.chart();
    if(!chart || event.altKey || event.ctrlKey || event.metaKey)return;
    const last=this.values().length-1;
    let next:number;
    switch(event.key){
      case 'ArrowLeft': next=index-1;break;
      case 'ArrowRight': next=index+1;break;
      case 'PageUp': next=index-chart.size;break;
      case 'PageDown': next=index+chart.size;break;
      case 'Home': next=0;break;
      case 'End': next=last;break;
      default:return;
    }
    event.preventDefault();
    this.selectAndFocus(Math.min(last,Math.max(0,next)));
  }

  selectAndFocus(index:number){
    if(index<0 || index>=this.values().length)return;
    this.selected.set(index);
    afterNextRender(()=>{
      const current=this.chart();
      if(current)this.targets()[this.selected()-current.start]?.nativeElement.focus({preventScroll:true});
    },{injector:this.injector});
  }
}
