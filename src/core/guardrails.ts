import type {
  AgeGroup,
  ChildVisitDraft,
  GuardrailIssue,
  RationType,
  RosterChild,
  VisitFieldName,
} from './types';

export const WHO_WEIGHT_MIN_KG = 1.5;
export const WHO_WEIGHT_MAX_KG = 30.0;
export const WHO_HEIGHT_MIN_CM = 45.0;
export const WHO_HEIGHT_MAX_CM = 125.0;

const VALID_AGE_GROUPS: AgeGroup[] = ['0-6m', '6m-3y', '3y-6y', 'unknown'];
const VALID_RATIONS: RationType[] = ['THR', 'HCM', 'NONE', 'UNKNOWN'];

export function normalizeName(name: string | null | undefined): string {
  return (name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function evaluateWhoGuardrails(
  draft: Pick<ChildVisitDraft, 'child_name' | 'mother_name' | 'weight_kg' | 'height_cm'>,
  roster: RosterChild[]
): GuardrailIssue[] {
  const issues: GuardrailIssue[] = [];

  if (draft.weight_kg !== null && draft.weight_kg !== undefined && !Number.isNaN(draft.weight_kg)) {
    if (draft.weight_kg < WHO_WEIGHT_MIN_KG) {
      issues.push({
        code: 'WHO_WEIGHT_LOW',
        field: 'weight_kg',
        severity: 'error',
        message_en: `Weight ${draft.weight_kg} kg is below WHO 0–60m threshold (${WHO_WEIGHT_MIN_KG} kg). Please verify reading.`,
        message_hi: `वजन ${draft.weight_kg} किलो बहुत कम है (1.5 किलो से कम)। कृपया दोबारा जांचें।`,
      });
    } else if (draft.weight_kg > WHO_WEIGHT_MAX_KG) {
      issues.push({
        code: 'WHO_WEIGHT_HIGH',
        field: 'weight_kg',
        severity: 'error',
        message_en: `Weight ${draft.weight_kg} kg exceeds WHO 0–60m threshold (${WHO_WEIGHT_MAX_KG} kg). Please verify reading.`,
        message_hi: `वजन ${draft.weight_kg} किलो बहुत ज्यादा है (30 किलो से ऊपर)। कृपया दोबारा जांचें।`,
      });
    }
  }

  if (draft.height_cm !== null && draft.height_cm !== undefined && !Number.isNaN(draft.height_cm)) {
    if (draft.height_cm < WHO_HEIGHT_MIN_CM) {
      issues.push({
        code: 'WHO_HEIGHT_LOW',
        field: 'height_cm',
        severity: 'error',
        message_en: `Height ${draft.height_cm} cm is below WHO 0–60m threshold (${WHO_HEIGHT_MIN_CM} cm). Please verify reading.`,
        message_hi: `कद ${draft.height_cm} सेमी बहुत कम है (45 सेमी से कम)। कृपया दोबारा जांचें।`,
      });
    } else if (draft.height_cm > WHO_HEIGHT_MAX_CM) {
      issues.push({
        code: 'WHO_HEIGHT_HIGH',
        field: 'height_cm',
        severity: 'error',
        message_en: `Height ${draft.height_cm} cm exceeds WHO 0–60m threshold (${WHO_HEIGHT_MAX_CM} cm). Please verify reading.`,
        message_hi: `कद ${draft.height_cm} सेमी बहुत ज्यादा है (125 सेमी से ऊपर)। कृपया दोबारा जांचें।`,
      });
    }
  }

  const normalizedChild = normalizeName(draft.child_name);
  const hasMother = normalizeName(draft.mother_name).length > 0;

  if (normalizedChild.length > 0 && !hasMother) {
    const matchingChildren = roster.filter(
      (entry) => normalizeName(entry.child_name) === normalizedChild
    );

    if (matchingChildren.length > 1) {
      const candidateMothers = Array.from(
        new Set(matchingChildren.map((m) => m.mother_name).filter(Boolean))
      );
      issues.push({
        code: 'DUPLICATE_CHILD_NAME',
        field: 'mother_name',
        severity: 'warning',
        message_en: `Multiple children named "${draft.child_name}" found in centre roster. Select or speak mother's name.`,
        message_hi: `केंद्र की सूची में "${draft.child_name}" नाम के ${matchingChildren.length} बच्चे हैं। कृपया माँ का नाम चुनें या बोलें।`,
        candidate_mothers: candidateMothers,
      });
    }
  }

  return issues;
}

export function sanitizeAgeGroup(value: string | null | undefined): AgeGroup {
  const cleaned = (value ?? '').trim().toLowerCase();
  if (cleaned === '0-6m' || cleaned === '0-6' || cleaned === '0 to 6m') return '0-6m';
  if (cleaned === '6m-3y' || cleaned === '6m-3yr' || cleaned === '6m to 3y') return '6m-3y';
  if (cleaned === '3y-6y' || cleaned === '3y-6yr' || cleaned === '3 to 6y') return '3y-6y';
  return VALID_AGE_GROUPS.includes(cleaned as AgeGroup) ? (cleaned as AgeGroup) : 'unknown';
}

export function sanitizeRation(value: string | null | undefined): RationType {
  const cleaned = (value ?? '').trim().toUpperCase();
  if (VALID_RATIONS.includes(cleaned as RationType)) {
    return cleaned as RationType;
  }
  return 'UNKNOWN';
}

export function parseNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || value === 'null') {
    return null;
  }
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(num)) {
    return null;
  }
  return Math.round(num * 100) / 100;
}

export function applyFieldPatch(
  draft: ChildVisitDraft,
  field: VisitFieldName,
  newValue: string,
  readbackHindi?: string
): ChildVisitDraft {
  const updated: ChildVisitDraft = { ...draft };

  switch (field) {
    case 'child_name':
      updated.child_name = newValue.trim();
      break;
    case 'mother_name':
      updated.mother_name = newValue.trim() ? newValue.trim() : null;
      break;
    case 'age_group':
      updated.age_group = sanitizeAgeGroup(newValue);
      break;
    case 'weight_kg':
      updated.weight_kg = parseNullableNumber(newValue);
      break;
    case 'height_cm':
      updated.height_cm = parseNullableNumber(newValue);
      break;
    case 'ration_given':
      updated.ration_given = sanitizeRation(newValue);
      break;
  }

  updated.readback_hindi = readbackHindi?.trim() || buildHindiReadback(updated);
  return updated;
}

export function buildHindiReadback(
  draft: Pick<ChildVisitDraft, 'child_name' | 'mother_name' | 'weight_kg' | 'height_cm' | 'ration_given'>
): string {
  const parts: string[] = [];
  parts.push(draft.child_name || 'बच्चा');
  if (draft.mother_name) {
    parts.push(`माँ ${draft.mother_name}`);
  }
  if (draft.weight_kg !== null && draft.weight_kg !== undefined) {
    parts.push(`वजन ${draft.weight_kg} किलो`);
  }
  if (draft.height_cm !== null && draft.height_cm !== undefined) {
    parts.push(`कद ${draft.height_cm} सेमी`);
  }
  if (draft.ration_given === 'THR') {
    parts.push('THR राशन दिया गया');
  } else if (draft.ration_given === 'HCM') {
    parts.push('गर्म खाना HCM दिया गया');
  } else if (draft.ration_given === 'NONE') {
    parts.push('राशन नहीं दिया गया');
  }
  return `${parts.join(', ')}। सही है?`;
}
