import type { AgeGroup, ChildVisit, RationType } from './types';

export const POSHAN_CSV_HEADERS = [
  'Child Name',
  'Mother Name',
  'Age Group',
  'Weight (kg)',
  'Height (cm)',
  'Ration Given',
  'Recorded Time',
  'WHO Check',
] as const;

export function formatAgeGroupLabel(ageGroup: AgeGroup): string {
  switch (ageGroup) {
    case '0-6m':
      return '0–6m';
    case '6m-3y':
      return '6m–3y';
    case '3y-6y':
      return '3y–6y';
    default:
      return 'Unknown';
  }
}

export function formatRationLabel(ration: RationType): string {
  switch (ration) {
    case 'THR':
      return 'THR (Take Home Ration)';
    case 'HCM':
      return 'HCM (Hot Cooked Meal)';
    case 'NONE':
      return 'None';
    default:
      return 'Not Mentioned';
  }
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatPoshanCsv(visits: ChildVisit[]): string {
  const rows: string[] = [POSHAN_CSV_HEADERS.join(',')];

  for (const visit of visits) {
    const timeStr = formatTimeShort(visit.confirmedAt || visit.recordedAt);
    const checkStatus =
      visit.guardrailNotes.length > 0 ? visit.guardrailNotes.join('; ') : 'OK';

    const row = [
      visit.child_name,
      visit.mother_name ?? '',
      visit.age_group,
      visit.weight_kg ?? '',
      visit.height_cm ?? '',
      visit.ration_given,
      timeStr,
      checkStatus,
    ].map(escapeCsvCell);

    rows.push(row.join(','));
  }

  return rows.join('\n');
}

export function formatPoshanCopyRow(visit: ChildVisit): string {
  const mother = visit.mother_name ? ` (Maa: ${visit.mother_name})` : '';
  const weight = visit.weight_kg !== null ? `${visit.weight_kg} kg` : '--';
  const height = visit.height_cm !== null ? `${visit.height_cm} cm` : '--';
  return `${visit.child_name}${mother} | ${visit.age_group} | Wt: ${weight} | Ht: ${height} | Ration: ${visit.ration_given}`;
}

export function formatPoshanCopyAll(visits: ChildVisit[], centreName = 'AWC #14 Rampur'): string {
  const today = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const header = `BolNote — Aaj ki List (${centreName}, ${today})\nChild Name | Mother Name | Age Group | Weight (kg) | Height (cm) | Ration`;
  if (visits.length === 0) {
    return `${header}\n(No visits recorded today)`;
  }

  const lines = visits.map((v, idx) => {
    const wt = v.weight_kg !== null ? v.weight_kg.toString() : '-';
    const ht = v.height_cm !== null ? v.height_cm.toString() : '-';
    return `${idx + 1}. ${v.child_name} | ${v.mother_name ?? '-'} | ${v.age_group} | ${wt} | ${ht} | ${v.ration_given}`;
  });

  return `${header}\n${lines.join('\n')}`;
}

export function formatTimeShort(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

const HINDI_UNITS: Record<string, number> = {
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  cheh: 6,
  chhah: 6,
  saat: 7,
  sat: 7,
  aath: 8,
  ath: 8,
  nau: 9,
  das: 10,
  gyarah: 11,
  barah: 12,
  terah: 13,
  chaudah: 14,
  pandrah: 15,
  solah: 16,
  satrah: 17,
  atharah: 18,
  unnis: 19,
  bees: 20,
  pachas: 50,
  saath: 60,
  sattar: 70,
  bahattar: 72,
  pachhattar: 75,
  assi: 80,
  nabbe: 90,
  sau: 100,
};

/**
 * Normalizes common spoken Indian number fractions into decimals.
 * Examples: "saadhe aath" -> 8.5, "paune saat" -> 6.75, "sawa nau" -> 9.25, "bahattar" -> 72
 */
export function parseSpokenIndianNumber(phrase: string): number | null {
  const cleaned = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return null;

  const direct = Number(cleaned);
  if (Number.isFinite(direct)) return direct;

  if (cleaned === 'dedh') return 1.5;
  if (cleaned === 'dhai' || cleaned === 'adhaai') return 2.5;

  const parts = cleaned.split(' ');
  if (parts.length === 1 && parts[0] in HINDI_UNITS) {
    return HINDI_UNITS[parts[0]];
  }

  if (parts.length === 2) {
    const [prefix, unitWord] = parts;
    const base = HINDI_UNITS[unitWord] ?? (Number.isFinite(Number(unitWord)) ? Number(unitWord) : null);
    if (base !== null) {
      if (prefix === 'saadhe' || prefix === 'sadhe' || prefix === 'saade') {
        return base + 0.5;
      }
      if (prefix === 'paune' || prefix === 'pone') {
        return base - 0.25;
      }
      if (prefix === 'sawa' || prefix === 'sava') {
        return base + 0.25;
      }
    }
  }

  return null;
}
