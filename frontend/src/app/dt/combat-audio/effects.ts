import type { Clip } from './cues';

// An isolated repeatable noise source for short effects. Never sample the
// game's random stream, even when enabling sound halfway through a trial.
function noiseSource(){
  let seed=73;
  return ()=>((seed=Math.imul(seed,1664525)+1013904223|0)/2147483648);
}

const tau=2*Math.PI;

// A short transient, a falling pressure wave and filtered reflections.
// Mix into the local recording so pause, seek, volume and the existing
// compressor apply to the complete sound, including its decay.
function impactSamples(samples:Float32Array,rate:number,large:boolean){
  const original=samples.slice(),noise=noiseSource();
  const early=Math.round(rate*(large?.143:.064)),late=Math.round(rate*(large?.367:.123));
  const coefficient=1-Math.exp(-tau*(large?178:390)/rate);
  let low=0,mid=0;
  for(let i=0;i<samples.length;i++){
    const t=i/rate,grain=noise();
    low+=(grain-low)*coefficient;
    mid+=(grain-mid)*.24;
    const onset=Math.min(1,t*1150);
    const tail=Math.min(1,(samples.length-i-1)/(.047*rate));
    const body=Math.sin(tau*((large?43:79)*t+4.1*(1-Math.exp(-25*t))));
    const crack=(.34*grain+.38*mid)*Math.exp(-58*t);
    const pressure=(.41*body+1.09*low)*Math.exp(-(large?5.6:15)*t);
    const rumble=(.74*low+.12*mid)*Math.exp(-(large?2.1:8)*t);
    const echoes=.22*(original[i-early]??0)+.13*(original[i-late]??0);
    const mix=original[i]!+onset*tail*(crack+pressure+rumble+echoes);
    samples[i]=.94*Math.tanh(1.32*mix);
  }
}

/** Build two small mono loops once on opt-in. The uneven heel/toe contacts
 * leave room for the foot to lift. The rotor pulses modulate filtered air. */
export function movementSamples(kind:'steps'|'rotor',sampleRate:number){
  const samples=new Float32Array(sampleRate*2);
  const noise=noiseSource();
  let air=0;
  for(let i=0;i<samples.length;i++){
    const t=i/sampleRate;
    const grit=noise();
    air+=(grit-air)*.12;
    if(kind==='rotor'){
      const blade=(.5+.5*Math.cos(tau*14*t))**4;
      samples[i]=(.17+.65*blade)*(air+.24*Math.sin(tau*70*t))+.045*Math.sin(tau*105*t);
    }else{
      const foot=Math.floor(t*2),age=t-.5*foot;
      const heel=Math.exp(-age*34),toe=Math.exp(-Math.abs(age-.076)*48);
      const body=Math.sin(tau*age*(foot%2?116:101));
      samples[i]=Math.min(1,age*250)*(.45*heel*body+(.5*heel+.3*toe)*(air+.15*grit));
    }
  }
  return samples;
}

/** Match the peak of the very different local engine and aircraft recordings
 * before applying the quieter movement gains. Keep loop boundaries smooth. */
export function prepareSamples(clip:Clip,samples:Float32Array,sampleRate:number){
  if(clip==='engine'||clip==='jet'||clip==='steps'||clip==='rotor'){
    let peak=0;
    for(const sample of samples)peak=Math.max(peak,Math.abs(sample));
    if(!peak)return;
    const edge=.008*sampleRate;
    for(let i=0;i<samples.length;i++){
      const fade=Math.min(1,i/edge,(samples.length-1-i)/edge);
      samples[i]=samples[i]!*.32/peak*fade;
    }
    return;
  }
  if(clip==='blast'||clip==='hit')return impactSamples(samples,sampleRate,clip==='blast');
  if(clip!=='cannon'&&clip!=='burst'&&clip!=='sweep')return;
  // Layer a very short crack and falling low-frequency pressure wave into
  // the existing recording. One firing event still uses just one voice.
  const noise=noiseSource(),heavy=clip==='cannon';
  const decay=heavy?7.5:21;
  let air=0,low=0;
  for(let i=0;i<Math.min(samples.length,sampleRate*.48);i++){
    const t=i/sampleRate;
    air+=(noise()-air)*.42;
    low+=(air-low)*(1-Math.exp(-tau*258/sampleRate));
    const body=Math.sin(tau*((heavy?49:94)*t+3.5*(1-Math.exp(-33*t))));
    const echo=heavy&&t>.137?.51*low*Math.exp(-8*(t-.137)):0;
    const report=(heavy?.67:.43)*air*Math.exp(-72*t)+
      ((heavy?.45:.29)*body+(heavy?.82:0)*low)*Math.exp(-decay*t)+echo;
    samples[i]=Math.max(-.95,Math.min(.95,samples[i]!+Math.min(1,t*1200)*report));
  }
}
