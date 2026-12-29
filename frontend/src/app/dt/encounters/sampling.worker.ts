import { createSampler, type SampleRequest } from './sampling';

// Only the fictional game definition and sampling controls are required.
// No credentials, exercise IDs, source reports or saved projections are sent.
self.addEventListener('message',(event:MessageEvent<SampleRequest>)=>{
  const request=event.data;
  const sampler=createSampler(request);
  for(;;){
    const completed=sampler.step(100);
    if(completed===request.trials){
      self.postMessage({completed,result:sampler.finish()});
      return;
    }
    self.postMessage({completed});
  }
});
