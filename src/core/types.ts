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

export type SupportedLanguageId =
  | 'en'
  | 'hi'
  | 'mr'
  | 'ta'
  | 'or'
  | 'bn'
  | 'te'
  | 'gu'
  | 'kn'
  | 'ml'
  | 'pa'
  | 'bho';

export type SpeechLocale =
  | 'en-IN'
  | 'hi-IN'
  | 'mr-IN'
  | 'ta-IN'
  | 'or-IN'
  | 'bn-IN'
  | 'te-IN'
  | 'gu-IN'
  | 'kn-IN'
  | 'ml-IN'
  | 'pa-IN';

export type SupportedLangCode = SpeechLocale;

export type ReadbackMode = 'match_spoken' | SupportedLanguageId;

export interface LanguageOption {
  id: SupportedLanguageId;
  speechLocale: SpeechLocale;
  code: SpeechLocale;
  nativeLabel: string;
  englishLabel: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { id: 'en', speechLocale: 'en-IN', code: 'en-IN', nativeLabel: 'English (EN)', englishLabel: 'English' },
  { id: 'hi', speechLocale: 'hi-IN', code: 'hi-IN', nativeLabel: 'हिंदी (HI)', englishLabel: 'Hindi' },
  { id: 'mr', speechLocale: 'mr-IN', code: 'mr-IN', nativeLabel: 'मराठी (MR)', englishLabel: 'Marathi' },
  { id: 'ta', speechLocale: 'ta-IN', code: 'ta-IN', nativeLabel: 'தமிழ் (TA)', englishLabel: 'Tamil' },
  { id: 'or', speechLocale: 'or-IN', code: 'or-IN', nativeLabel: 'ଓଡ଼ିଆ (OR)', englishLabel: 'Odia' },
  { id: 'bn', speechLocale: 'bn-IN', code: 'bn-IN', nativeLabel: 'বাংলা (BN)', englishLabel: 'Bengali' },
  { id: 'te', speechLocale: 'te-IN', code: 'te-IN', nativeLabel: 'తెలుగు (TE)', englishLabel: 'Telugu' },
  { id: 'gu', speechLocale: 'gu-IN', code: 'gu-IN', nativeLabel: 'ગુજરાતી (GU)', englishLabel: 'Gujarati' },
  { id: 'kn', speechLocale: 'kn-IN', code: 'kn-IN', nativeLabel: 'ಕನ್ನಡ (KN)', englishLabel: 'Kannada' },
  { id: 'ml', speechLocale: 'ml-IN', code: 'ml-IN', nativeLabel: 'മലയാളം (ML)', englishLabel: 'Malayalam' },
  { id: 'pa', speechLocale: 'pa-IN', code: 'pa-IN', nativeLabel: 'ਪੰਜਾਬੀ (PA)', englishLabel: 'Punjabi' },
  { id: 'bho', speechLocale: 'hi-IN', code: 'hi-IN', nativeLabel: 'भोजपुरी / हरियाणवी (BHO)', englishLabel: 'Bhojpuri / Haryanvi' },
] as const;

export function isSupportedLanguageId(value: unknown): value is SupportedLanguageId {
  return typeof value === 'string' && SUPPORTED_LANGUAGES.some((lang) => lang.id === value);
}

export function getLanguageOption(id: SupportedLanguageId | string | undefined | null): LanguageOption {
  const match = SUPPORTED_LANGUAGES.find(
    (lang) => lang.id === id || lang.speechLocale === id
  );
  return match ?? SUPPORTED_LANGUAGES[0];
}

export function resolveSpeechLocale(id: SupportedLanguageId | SpeechLocale | string | undefined | null): SpeechLocale {
  return getLanguageOption(id).speechLocale;
}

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
  readbackText?: string;
  readbackLangCode?: SpeechLocale;
  detectedLanguage?: string;
  detectedLanguageCode?: SupportedLanguageId;
  transcript?: string;
  sourceQueueId?: string;
  entryMode?: 'voice' | 'manual' | 'photo';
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

export interface AiExtractionMetadata {
  extractionSource?: ExtractionSource;
  modelUsed?: string;
  detectedLanguage?: string;
  detectedLanguageCode?: SupportedLanguageId;
  readbackText?: string;
  readbackLangCode?: SpeechLocale;
  formOutputLanguage?: SupportedLanguageId;
  sttSource?: 'groq_whisper' | 'gemini_audio' | 'transcript';
}

export type AiToolResult =
  | ({
      tool: 'log_child_visit';
      args: LogChildVisitToolArgs;
      guardrails: GuardrailIssue[];
    } & AiExtractionMetadata)
  | ({
      tool: 'patch_visit_field';
      args: PatchVisitFieldToolArgs;
      patchedDraft?: ChildVisitDraft;
      guardrails: GuardrailIssue[];
    } & AiExtractionMetadata)
  | ({
      tool: 'ask_clarification';
      args: AskClarificationToolArgs;
      guardrails: [];
    } & AiExtractionMetadata);

export type ActiveScreen = 'record' | 'pending' | 'summary';
