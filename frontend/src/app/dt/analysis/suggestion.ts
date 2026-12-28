import type { Prediction } from '../../core/openapi';

type Alternative = Pick<Prediction, 'option_version_id'|'name'|'feasible'|'support'|'limitations'|'score'|
  'score_min'|'score_max'|'staff_min'|'completion_xt'|'deadline_margin_min'>;

/** Describe the saved choice. Never infer a winner from scores or substitute another option. */
export function describeSuggestion<T extends Alternative>(choice:string|null, candidates:readonly T[]){
  if(!choice)return null;
  const eligible=candidates.filter(c=>c.feasible && c.support==='synthetic_only' && !c.limitations.length);
  const plan=eligible.find(c=>c.option_version_id===choice);
  if(!plan || candidates.filter(c=>c.option_version_id===choice).length!==1)return null;
  // Preserve submission order for ties, as in the saved ranking.
  const next=eligible.filter(c=>c!==plan).sort((a,b)=>b.score-a.score || a.staff_min-b.staff_min)[0];
  if(!next)return {plan,summary:'Only this plan met the constraints and stayed within the model’s training range.',overlap:false};

  const earlier=plan.completion_xt && next.completion_xt
    ?(Date.parse(next.completion_xt)-Date.parse(plan.completion_xt))/60_000:NaN;
  const extra=plan.staff_min-next.staff_min;
  const timing=!Number.isFinite(earlier)?'':earlier===0?'finishes at the same time and ':
    `finishes ${Math.abs(earlier)<1?'under 1':Number(Math.abs(earlier).toFixed(2))} min ${earlier>0?'earlier':'later'} and `;
  const effort=extra===0?'uses the same staff time':
    `uses ${Math.abs(extra)} ${extra>0?'more':'fewer'} staff-minute${Math.abs(extra)===1?'':'s'}`;
  return {
    plan,
    summary:`Compared with ${next.name}, this plan ${timing}${effort} on the original schedule.`,
    overlap:plan.score_min<=next.score_max && next.score_min<=plan.score_max,
  };
}
