import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';
import {
  applyFieldPatch,
  buildHindiReadback,
  evaluateWhoGuardrails,
  parseNullableNumber,
  sanitizeAgeGroup,
  sanitizeRation,
} from '../core/guardrails.js';
import type {
  AiToolResult,
  ChildVisitDraft,
  RosterChild,
  VisitFieldName,
} from '../core/types.js';

export const BOLNOTE_MODEL = 'gemini-4-hydrogen';

export const BOLNOTE_SYSTEM_INSTRUCTION = `You are the Voice-AI extraction engine for BolNote, an offline-first voice notebook for Indian Anganwadi workers and ASHAs logging child growth and ration visits for Poshan Tracker.
INPUT: You will receive a short spoken audio clip (or transcript) in Hindi, Hinglish, or regional Indian accents (Haryanvi, Bhojpuri, Chhattisgarhi, Marathi, Tamil, Odia) mixed with English units like kilo, kg, cm, height, weight, ration, THR, or HCM. You may also receive the centre's existing child roster and the currently active draft record.
YOUR JOB:
1. Decide which tool to call:
- Call \`log_child_visit\` when the worker records a new child visit.
- Call \`patch_visit_field\` when the worker is correcting a single field on the active draft (e.g., 'Nahi, wajan 8.2 kilo hai').
- Call \`ask_clarification\` ONLY if the audio is unintelligible noise or completely missing the child's name.
2. EXTRACTION RULES:
- Normalize spoken Indian numbers and fractions into decimals: 'saadhe aath' -> 8.5, 'paune saat' -> 6.75, 'sawa nau' -> 9.25, 'bahattar' -> 72.
- Map ration mentions strictly to one of: 'THR', 'HCM', 'NONE', or 'UNKNOWN'.
- Never guess or invent missing numbers. If height or weight is not spoken, set it to null.
- Preserve exact spoken numbers even if they sound unusually high or low (so the WHO guardrail can catch and warn the worker cleanly).
- Provide a \`confidence\` score from 0.0 to 1.0 and \`readback_hindi\`: a short polite Hindi confirmation ending with 'Sahi hai?'.`;

export const logChildVisitDeclaration: FunctionDeclaration = {
  name: 'log_child_visit',
  description:
    'Log a new child growth and ration visit spoken by the Anganwadi worker or ASHA for Poshan Tracker.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      child_name: {
        type: Type.STRING,
        description: "Child's first or full name as spoken.",
      },
      mother_name: {
        type: Type.STRING,
        nullable: true,
        description: "Mother's name if spoken; otherwise null.",
      },
      age_group: {
        type: Type.STRING,
        enum: ['0-6m', '6m-3y', '3y-6y', 'unknown'],
        description: 'Poshan Tracker age bracket: 0-6m, 6m-3y, 3y-6y, or unknown.',
      },
      weight_kg: {
        type: Type.NUMBER,
        nullable: true,
        description:
          'Weight in kilograms normalized to decimal. Preserve exact spoken value even if out of WHO bounds. Set null if not spoken.',
      },
      height_cm: {
        type: Type.NUMBER,
        nullable: true,
        description:
          'Height or length in centimeters normalized to decimal. Preserve exact spoken value even if out of WHO bounds. Set null if not spoken.',
      },
      ration_given: {
        type: Type.STRING,
        enum: ['THR', 'HCM', 'NONE', 'UNKNOWN'],
        description:
          'Ration category strictly mapped to THR (Take Home Ration), HCM (Hot Cooked Meal), NONE, or UNKNOWN.',
      },
      confidence: {
        type: Type.NUMBER,
        description: 'Extraction confidence score between 0.0 and 1.0.',
      },
      readback_hindi: {
        type: Type.STRING,
        description: "Short polite Hindi confirmation ending with 'Sahi hai?' or 'सही है?'.",
      },
    },
    required: ['child_name', 'age_group', 'ration_given', 'confidence', 'readback_hindi'],
  },
};

export const patchVisitFieldDeclaration: FunctionDeclaration = {
  name: 'patch_visit_field',
  description:
    'Correct a single field on the currently active child visit draft when the worker speaks a correction.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      field: {
        type: Type.STRING,
        enum: ['child_name', 'mother_name', 'age_group', 'weight_kg', 'height_cm', 'ration_given'],
        description: 'The exact draft field to update.',
      },
      new_value: {
        type: Type.STRING,
        description:
          'The normalized new value as a string (e.g., "8.2" for weight_kg, "Sunita Devi" for mother_name, "HCM" for ration_given).',
      },
      readback_hindi: {
        type: Type.STRING,
        description: "Short polite Hindi confirmation of the change ending with 'Sahi hai?'.",
      },
    },
    required: ['field', 'new_value', 'readback_hindi'],
  },
};

export const askClarificationDeclaration: FunctionDeclaration = {
  name: 'ask_clarification',
  description:
    'Request clarification ONLY when the audio is unintelligible noise or completely missing the child name (and not a valid patch on an active draft).',
  parameters: {
    type: Type.OBJECT,
    properties: {
      reason: {
        type: Type.STRING,
        description: 'Short explanation of why clarification is needed.',
      },
      prompt_hindi: {
        type: Type.STRING,
        description: 'Polite short Hindi prompt asking the worker to repeat clearly.',
      },
    },
    required: ['reason', 'prompt_hindi'],
  },
};

export const BOLNOTE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  logChildVisitDeclaration,
  patchVisitFieldDeclaration,
  askClarificationDeclaration,
];

const PLACEHOLDER_API_KEYS = new Set([
  'MY_GEMINI_API_KEY',
  'your_google_ai_studio_key_here',
  'YOUR_GEMINI_API_KEY',
]);

export function isGeminiKeyConfigured(): boolean {
  const key = (process.env.GEMINI_API_KEY ?? '').trim();
  return key.length > 0 && !PLACEHOLDER_API_KEYS.has(key);
}

function getGenAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface ExtractVisitRequest {
  audioBase64?: string;
  mimeType?: string;
  transcript?: string;
  roster: RosterChild[];
  activeDraft?: ChildVisitDraft | null;
}

export async function extractChildVisitWithGemini(
  req: ExtractVisitRequest
): Promise<AiToolResult> {
  if (!isGeminiKeyConfigured()) {
    throw new Error('GEMINI_API_KEY_NOT_SET');
  }

  const ai = getGenAiClient();

  const rosterSummary =
    req.roster.length > 0
      ? req.roster
          .map(
            (r) =>
              `- ${r.child_name} (Mother: ${r.mother_name}, Age: ${r.age_group}${
                r.last_weight_kg != null ? `, Last Wt: ${r.last_weight_kg}kg` : ''
              })`
          )
          .join('\n')
      : 'None provided';

  const activeDraftBlock = req.activeDraft
    ? `CURRENTLY ACTIVE DRAFT RECORD (use patch_visit_field if the worker is correcting one field on this draft):\n${JSON.stringify(
        {
          child_name: req.activeDraft.child_name,
          mother_name: req.activeDraft.mother_name,
          age_group: req.activeDraft.age_group,
          weight_kg: req.activeDraft.weight_kg,
          height_cm: req.activeDraft.height_cm,
          ration_given: req.activeDraft.ration_given,
        },
        null,
        2
      )}`
    : 'CURRENTLY ACTIVE DRAFT RECORD: None';

  const contextText = [
    `CENTRE CHILD ROSTER:\n${rosterSummary}`,
    activeDraftBlock,
    req.transcript?.trim()
      ? `SPOKEN TRANSCRIPT FROM WORKER:\n"${req.transcript.trim()}"`
      : 'SPOKEN INPUT: Listen carefully to the attached audio recording from the Anganwadi worker and call the appropriate tool.',
  ].join('\n\n');

  const parts: Part[] = [{ text: contextText }];

  if (req.audioBase64 && req.audioBase64.trim().length > 0) {
    parts.push({
      inlineData: {
        mimeType: req.mimeType || 'audio/webm',
        data: req.audioBase64,
      },
    });
  }

  const response = await ai.models.generateContent({
    model: BOLNOTE_MODEL,
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction: BOLNOTE_SYSTEM_INSTRUCTION,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      tools: [{ functionDeclarations: BOLNOTE_TOOL_DECLARATIONS }],
      toolConfig: {
        functionCallingConfig: {
          mode: FunctionCallingConfigMode.ANY,
        },
      },
    },
  });

  const functionCall = response.functionCalls?.[0];
  if (!functionCall || !functionCall.name) {
    return {
      tool: 'ask_clarification',
      args: {
        reason: 'Could not extract structured visit fields from the voice note.',
        prompt_hindi: 'आवाज़ साफ़ नहीं सुनाई दी। कृपया बच्चे का नाम और वजन फिर से बोलें।',
      },
      guardrails: [],
    };
  }

  const rawArgs = (functionCall.args ?? {}) as Record<string, unknown>;

  if (functionCall.name === 'log_child_visit') {
    const childName = String(rawArgs.child_name ?? '').trim();
    const motherNameRaw = rawArgs.mother_name;
    const motherName =
      motherNameRaw === null || motherNameRaw === undefined || String(motherNameRaw).trim() === ''
        ? null
        : String(motherNameRaw).trim();
    const ageGroup = sanitizeAgeGroup(String(rawArgs.age_group ?? 'unknown'));
    const weightKg = parseNullableNumber(rawArgs.weight_kg);
    const heightCm = parseNullableNumber(rawArgs.height_cm);
    const rationGiven = sanitizeRation(String(rawArgs.ration_given ?? 'UNKNOWN'));
    const confidenceRaw = Number(rawArgs.confidence);
    const confidence = Number.isFinite(confidenceRaw)
      ? Math.max(0, Math.min(1, Math.round(confidenceRaw * 100) / 100))
      : 0.85;
    const readbackHindi =
      String(rawArgs.readback_hindi ?? '').trim() ||
      buildHindiReadback({
        child_name: childName,
        mother_name: motherName,
        weight_kg: weightKg,
        height_cm: heightCm,
        ration_given: rationGiven,
      });

    const guardrails = evaluateWhoGuardrails(
      {
        child_name: childName,
        mother_name: motherName,
        weight_kg: weightKg,
        height_cm: heightCm,
      },
      req.roster
    );

    return {
      tool: 'log_child_visit',
      args: {
        child_name: childName,
        mother_name: motherName,
        age_group: ageGroup,
        weight_kg: weightKg,
        height_cm: heightCm,
        ration_given: rationGiven,
        confidence,
        readback_hindi: readbackHindi,
      },
      guardrails,
    };
  }

  if (functionCall.name === 'patch_visit_field') {
    const field = String(rawArgs.field ?? 'weight_kg') as VisitFieldName;
    const newValue = String(rawArgs.new_value ?? '');
    const readbackHindi =
      String(rawArgs.readback_hindi ?? '').trim() || 'बदलाव सेव किया गया। सही है?';

    const patchedDraft = req.activeDraft
      ? applyFieldPatch(req.activeDraft, field, newValue, readbackHindi)
      : undefined;

    const guardrails = patchedDraft
      ? evaluateWhoGuardrails(patchedDraft, req.roster)
      : [];

    return {
      tool: 'patch_visit_field',
      args: {
        field,
        new_value: newValue,
        readback_hindi: readbackHindi,
      },
      patchedDraft,
      guardrails,
    };
  }

  return {
    tool: 'ask_clarification',
    args: {
      reason: String(rawArgs.reason ?? 'Missing child name or unclear audio.'),
      prompt_hindi:
        String(rawArgs.prompt_hindi ?? '').trim() ||
        'कृपया बच्चे का नाम, वजन और राशन साफ़-साफ़ बोलें।',
    },
    guardrails: [],
  };
}
