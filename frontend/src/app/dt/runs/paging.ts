import type { ParamMap } from '@angular/router';

export const runPageSizes=[5,10,25,50];
export interface RunPageRequest {page:number;pageSize:number}
export interface RunPage extends RunPageRequest {
  total:number;
  pages:number;
  start:number;
  end:number;
  numbers:(number|null)[];
}

export function readRunPage(query:ParamMap):RunPageRequest {
  const positive=(key:string,fallback:number)=>{
    const values=query.getAll(key);
    const value=values.length===1?values[0]:'';
    return value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(+value)?+value:fallback;
  };
  const size=positive('pageSize',10);
  return {page:positive('page',1),pageSize:runPageSizes.includes(size)?size:10};
}

// First and last stay reachable even in long histories. No array proportional
// to the number of stored runs is created for the navigation controls.
function pageNumbers(page:number,pages:number):(number|null)[]{
  if(pages<=7)return Array.from({length:pages},(_,index)=>index+1);
  if(page<=4)return [1,2,3,4,5,null,pages];
  if(page>=pages-3)return [1,null,pages-4,pages-3,pages-2,pages-1,pages];
  return [1,null,page-1,page,page+1,null,pages];
}

export function runPage(total:number,request:RunPageRequest):RunPage{
  const {pageSize}=request;
  const pages=Math.max(1,Math.ceil(total/pageSize));
  const page=Math.min(pages,Math.max(1,request.page));
  const start=(page-1)*pageSize;
  return {total,pages,page,pageSize,start,end:Math.min(start+pageSize,total),numbers:pageNumbers(page,pages)};
}

export function resizeRunPage(current:RunPage,pageSize:number):RunPageRequest {
  // Keep the first visible run on screen when changing the row count.
  return {page:Math.floor(current.start/pageSize)+1,pageSize};
}
