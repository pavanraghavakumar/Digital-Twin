/** Reduce only the drawing buffer under sustained playback pressure.
 * Map coordinates, labels and pointer rays always use the CSS viewport. */
export class StoryResolution {
  private prior?: number;
  private slow=0;
  private fast=0;
  private level=0;

  sample(now:number,playing:boolean,width:number,height:number,pixelRatio:number):number {
    const native=Math.min(1.5,pixelRatio||1);
    const elapsed=this.prior===undefined?0:now-this.prior;
    this.prior=playing?now:undefined;
    // A pause, interactive inspection or a rebased player clock isn't a
    // sample of rendering speed. Always show the full still on pause.
    if(!playing||elapsed<=0||elapsed>1200){
      this.slow=this.fast=0;
      if(!playing)return native;
    }else{
      this.slow=elapsed>48?this.slow+1:0;
      this.fast=elapsed<34?this.fast+1:0;
      if(this.slow>=6){
        this.level=Math.min(2,this.level+1);
        this.slow=0;
      }else if(this.fast>=120){
        this.level=Math.max(0,this.level-1);
        this.fast=0;
      }
    }
    if(!this.level)return native;
    // Keep small viewports readable. Never increase a sub-1 device ratio.
    const longEdge=Math.max(1,width,height);
    const cap=this.level===1?Math.min(.75,850/longEdge):Math.min(.5,600/longEdge);
    return Math.min(native,Math.max(360/longEdge,cap));
  }
}
