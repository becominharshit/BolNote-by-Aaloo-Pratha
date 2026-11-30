export type AgeGroup = '0-6m' | '6m-3y' | '3y-6y' | 'unknown';

export type RationType = 'THR' | 'HCM' | 'NONE' | 'UNKNOWN';

export type VisitFieldName =
  | 'child_name'
  | 'mother_name'
  | 'age_group'
  | 'weight_kg'
  | 'height_cm'
  | 'ration_given';

export interface RosterChild {
  id: string;
  child_name: string;
  mother_name: string;
  age_group: AgeGroup;
  last_weight_kg?: number | null;
  last_height_cm?: number | null;
}

export interface GuardrailIssue {
  code: 'WHO_WEIGHT_LOW' | 'WHO_WEIGHT_HIGH' | 'WHO_HEIGHT_LOW' | 'WHO_HEIGHT_HIGH' | 'DUPLICATE_CHILD_NAME';
  field: 'weight_kg' | 'height_cm' | 'mother_name';
  severity: 'error' | 'warning';
  message_en: string;
  message_hi: string;
  candidate_mothers?: string[];
}

export type ExtractionSource = 'gemini' | 'local_fallback';

export type SupportedLangCode = 'hi-IN' | 'mr-IN' | 'ta-IN' | 'or-IN';

export interface LanguageOption {
  code: SupportedLangCode;
  nativeLabel: string;
  englishLabel: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { code: 'hi-IN', nativeLabel: 'हिंदी (HI)', englishLabel: 'Hindi' },
  { code: 'mr-IN', nativeLabel: 'मराठी (MR)', englishLabel: 'Marathi' },
  { code: 'ta-IN', nativeLabel: 'தமிழ் (TA)', englishLabel: 'Tamil' },
  { code: 'or-IN', nativeLabel: 'ଓଡ଼ିଆ (OR)', englishLabel: 'Odia' },
] as const;

export interface ChildVisitDraft {
  id: string;
  child_name: string;
  mother_name: string | null;
  age_group: AgeGroup;
  weight_kg: number | null;
  height_cm: number | null;
  ration_given: RationType;
  confidence: number;
  readback_hindi: string;
  transcript?: string;
  sourceQueueId?: string;
  entryMode?: 'voice' | 'manual';
  sourceAudioDataUrl?: string;
  recordedAt: string;
}

export interface ChildVisit extends ChildVisitDraft {
  confirmedAt: string;
  guardrailNotes: string[];
}

export interface QueuedVoiceNote {
  id: string;
  createdAt: string;
  durationSec: number;
  audioDataUrl?: string;
  mimeType?: string;
  transcript?: string;
  status: 'queued' | 'syncing' | 'error';
  errorMessage?: string;
}

export interface LogChildVisitToolArgs {
  child_name: string;
  mother_name?: string | null;
  age_group: AgeGroup;
  weight_kg?: number | null;
  height_cm?: number | null;
  ration_given: RationType;
  confidence: number;
  readback_hindi: string;
}

export interface PatchVisitFieldToolArgs {
  field: VisitFieldName;
  new_value: string;
  readback_hindi: string;
}

export interface AskClarificationToolArgs {
  reason: string;
  prompt_hindi: string;
}

export type AiToolResult =
  | {
      tool: 'log_child_visit';
      args: LogChildVisitToolArgs;
      guardrails: GuardrailIssue[];
      extractionSource?: ExtractionSource;
      modelUsed?: string;
    }
  | {
      tool: 'patch_visit_field';
      args: PatchVisitFieldToolArgs;
      patchedDraft?: ChildVisitDraft;
      guardrails: GuardrailIssue[];
      extractionSource?: ExtractionSource;
      modelUsed?: string;
    }
  | {
      tool: 'ask_clarification';
      args: AskClarificationToolArgs;
      guardrails: [];
      extractionSource?: ExtractionSource;
      modelUsed?: string;
    };

export type ActiveScreen = 'record' | 'pending' | 'summary';
