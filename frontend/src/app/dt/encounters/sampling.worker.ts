import { createSampler, type SampleRequest } from './sampling';

// No session credentials or exercise data cross this boundary.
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
