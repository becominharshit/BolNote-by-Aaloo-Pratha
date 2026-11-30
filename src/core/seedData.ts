import type { ChildVisit, QueuedVoiceNote, RosterChild } from './types';

export const CENTRE_NAME = 'AWC #14 · Rampur Block';

export const SEED_ROSTER: RosterChild[] = [
  {
    id: 'r-1',
    child_name: 'Aarav',
    mother_name: 'Sunita Devi',
    age_group: '6m-3y',
    last_weight_kg: 8.3,
    last_height_cm: 71.5,
  },
  {
    id: 'r-2',
    child_name: 'Aarav',
    mother_name: 'Kavita Yadav',
    age_group: '3y-6y',
    last_weight_kg: 13.4,
    last_height_cm: 94.0,
  },
  {
    id: 'r-3',
    child_name: 'Pihu',
    mother_name: 'Meena Kumari',
    age_group: '6m-3y',
    last_weight_kg: 9.1,
    last_height_cm: 75.0,
  },
  {
    id: 'r-4',
    child_name: 'Pihu',
    mother_name: 'Rekha Sharma',
    age_group: '0-6m',
    last_weight_kg: 5.4,
    last_height_cm: 59.5,
  },
  {
    id: 'r-5',
    child_name: 'Rohan',
    mother_name: 'Geeta Devi',
    age_group: '3y-6y',
    last_weight_kg: 14.2,
    last_height_cm: 98.0,
  },
  {
    id: 'r-6',
    child_name: 'Chutki',
    mother_name: 'Savitri Devi',
    age_group: '0-6m',
    last_weight_kg: 4.9,
    last_height_cm: 57.0,
  },
  {
    id: 'r-7',
    child_name: 'Kabir',
    mother_name: 'Anita Verma',
    age_group: '6m-3y',
    last_weight_kg: 10.6,
    last_height_cm: 81.0,
  },
];

function hoursAgoIso(hoursAgo: number): string {
  return new Date(Date.now() - hoursAgo * 3600 * 1000).toISOString();
}

export const SEED_VISITS: ChildVisit[] = [
  {
    id: 'v-seed-1',
    child_name: 'Rohan',
    mother_name: 'Geeta Devi',
    age_group: '3y-6y',
    weight_kg: 14.5,
    height_cm: 99,
    ration_given: 'HCM',
    confidence: 0.96,
    readback_hindi: 'रोहन, माँ गीता देवी, वजन 14.5 किलो, कद 99 सेमी, गर्म खाना HCM दिया गया। सही है?',
    transcript: 'Rohan, maa Geeta Devi, umar chaar saal, wajan saadhe chaudah kilo, height 99 cm, garam khana HCM diya.',
    recordedAt: hoursAgoIso(2.4),
    confirmedAt: hoursAgoIso(2.35),
    guardrailNotes: [],
  },
  {
    id: 'v-seed-2',
    child_name: 'Chutki',
    mother_name: 'Savitri Devi',
    age_group: '0-6m',
    weight_kg: 5.25,
    height_cm: 58.5,
    ration_given: 'THR',
    confidence: 0.94,
    readback_hindi: 'चुटकी, माँ सावित्री देवी, वजन 5.25 किलो, कद 58.5 सेमी, THR राशन दिया गया। सही है?',
    transcript: 'Chutki, maa Savitri Devi, chaar mahine ki hai, weight sawa paanch kilo, kad 58.5 cm, THR diya.',
    recordedAt: hoursAgoIso(1.6),
    confirmedAt: hoursAgoIso(1.55),
    guardrailNotes: [],
  },
  {
    id: 'v-seed-3',
    child_name: 'Kabir',
    mother_name: 'Anita Verma',
    age_group: '6m-3y',
    weight_kg: 10.75,
    height_cm: 82,
    ration_given: 'THR',
    confidence: 0.95,
    readback_hindi: 'कबीर, माँ अनीता वर्मा, वजन 10.75 किलो, कद 82 सेमी, THR राशन दिया गया। सही है?',
    transcript: 'Kabir, maa Anita Verma, do saal ka, wajan paune gyarah kilo, height 82 cm, THR ration mila.',
    recordedAt: hoursAgoIso(0.8),
    confirmedAt: hoursAgoIso(0.75),
    guardrailNotes: [],
  },
];

export const SEED_OFFLINE_QUEUE: QueuedVoiceNote[] = [
  {
    id: 'q-seed-1',
    createdAt: hoursAgoIso(0.4),
    durationSec: 6,
    transcript: 'Pihu, maa Meena Kumari, do saal, wajan sawa nau kilo, kad 76 cm, THR diya gaya',
    status: 'queued',
  },
];

export interface SampleUtterance {
  id: string;
  label: string;
  hint: string;
  transcript: string;
  requiresActiveDraft?: boolean;
}

export const SAMPLE_UTTERANCES: SampleUtterance[] = [
  {
    id: 'sample-normal',
    label: 'Aarav · 8.5 kg · THR',
    hint: 'Fractions: saadhe aath, bahattar',
    transcript:
      'Aarav, maa Sunita Devi, dedh saal ka hai, wajan saadhe aath kilo, kad bahattar cm, THR ration diya.',
  },
  {
    id: 'sample-duplicate',
    label: 'Aarav (No mother)',
    hint: 'Triggers duplicate roster check',
    transcript:
      'Aarav ka wajan paune saat kilo aur height 71 cm, ration THR diya.',
  },
  {
    id: 'sample-who-alert',
    label: 'Munna · 38 kg outlier',
    hint: 'Triggers WHO >30 kg guardrail',
    transcript:
      'Munna, maa Radha Devi, do saal, wajan 38 kilo, kad 74 cm, HCM diya.',
  },
  {
    id: 'sample-patch',
    label: 'Correct weight -> 8.2 kg',
    hint: 'Patches active draft via voice',
    transcript: 'Nahi, wajan 8.2 kilo hai.',
    requiresActiveDraft: true,
  },
];
