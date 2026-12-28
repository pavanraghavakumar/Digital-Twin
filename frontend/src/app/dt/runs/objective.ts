import { Pipe, type PipeTransform } from '@angular/core';

/** Completion and objective attainment are independent facts in the run API. */
@Pipe({name:'objectiveOutcome'})
export class ObjectiveOutcomePipe implements PipeTransform {
  transform(met:boolean|null|undefined, full=false) {
    if (met==null) return full?'Objective not evaluated':'Not evaluated';
    if (met) return full?'Objective met':'Met';
    return full?'Objective missed':'Missed';
  }
}
