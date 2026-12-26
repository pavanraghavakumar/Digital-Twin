/** Prefer a requested record, then the area's documented starting point.
 * Both marker-only packages and full scenes use the same selection policy. */
interface Choice {
  key: string;
  label: string;
  record: { id: string; name: string } | null;
  visual: { model: { model_key: string } } | null;
}

const initialModels: ReadonlyMap<string, string> = new Map([
  ['EX-YARD-01', 'generator'],
  ['EX-AIR-01', 'observation post'],
  ['EX-PORT-01', 'service berth'],
]);

function matches(value: string | undefined, target: string): boolean {
  const name = value?.trim().toLowerCase().replace(/[-_\s]+/g, ' ');
  return name === target || !!name?.startsWith(target + ' ');
}

export function initialSelection(code: string, rows: readonly Choice[], requested: string | null): string | null {
  const selection = requested && rows.find(item => item.key === requested || item.record?.id === requested);
  if (selection) return selection.key;
  const station=code==='EX-AIR-01'?'POST-01':code==='EX-PORT-01'?'BERTH-01':null;
  if(station&&rows.some(row=>row.key===station))return station;
  const target = initialModels.get(code);
  if (target) {
    const model = rows.find(item => matches(item.visual?.model.model_key, target));
    if (model) return model.key;
    const record = rows.find(item => matches(item.record?.name, target) || matches(item.label, target)
      || (code === 'EX-YARD-01' && matches(item.record?.name, 'portable generator')));
    if (record) return record.key;
  }
  return rows[0]?.key ?? null;
}
