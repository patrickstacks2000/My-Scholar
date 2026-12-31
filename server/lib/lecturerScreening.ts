import {
  buildDeterministicAiScreening,
  type AiScreeningResult,
  type AiScreeningStatus,
  type LecturerProfileDraftInput,
  normalizeAvailabilityText,
  normalizeCoursesTaughtTags,
} from '../../src/utils/lecturerOnboarding.ts';

const SCREENING_TIMEOUT_MS = 12000;

function extractJsonObject(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeAiStatus(raw: unknown, fallback: AiScreeningStatus): AiScreeningStatus {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'ready_for_approval' || val === 'needs_review' || val === 'flagged') {
    return val;
  }
  return fallback;
}

function normalizeBullets(raw: unknown, fallback: string[]): string[] {
  if (Array.isArray(raw)) {
    const cleaned = raw
      .map((item) => String(item ?? '').trim().replace(/^[-•*]\s*/, ''))
      .filter((s) => s.length >= 6)
      .slice(0, 3);
    if (cleaned.length >= 2) return cleaned;
  }
  if (typeof raw === 'string' && raw.trim().length > 10) {
    const lines = raw
      .split(/\n+/)
      .map((l) => l.trim().replace(/^[-•*]\s*/, ''))
      .filter((l) => l.length >= 6)
      .slice(0, 3);
    if (lines.length >= 2) return lines;
  }
  return fallback.slice(0, 3);
}

/**
 * Runs structured AI pre-screening for a submitted, 100%-complete lecturer profile.
 * Always falls back cleanly to the deterministic heuristic engine if no AI key is
 * configured or the provider errors/times out.
 *
 * SECURITY: This function NEVER grants verified status or flips is_verified_lecturer.
 * Human admin approval is always required.
 */
export async function runLecturerAiPreScreening(
  input: LecturerProfileDraftInput,
  options?: {
    duplicateMatchFound?: boolean;
    duplicateReason?: string | null;
    groqKey?: string;
    geminiKey?: string;
    groqModel?: string;
    geminiModel?: string;
    fetchImpl?: typeof fetch;
  }
): Promise<AiScreeningResult> {
  const baseline = buildDeterministicAiScreening(input, {
    duplicateMatchFound: options?.duplicateMatchFound,
    duplicateReason: options?.duplicateReason,
  });

  const groqKey = options?.groqKey?.trim();
  const geminiKey = options?.geminiKey?.trim();
  if (!groqKey && !geminiKey) {
    return baseline;
  }

  const courses = normalizeCoursesTaughtTags(input.courses_taught);
  const email = String(input.correspondence_email || input.email || '').trim();
  const domain = email.includes('@') ? email.split('@')[1] : 'unknown';

  const systemPrompt = [
    'You are a careful academic compliance pre-screener for My Scholar (Zambia).',
    'Review the submitted lecturer profile for:',
    '1. Completeness & specificity of qualifications, experience, and course tags.',
    '2. Consistency between email domain (institutional vs generic Gmail), institution, qualifications, program_name, and courses_taught.',
    '3. Red flags: spam, promotional claims, unrealistic titles, placeholder text, or duplicate profile risk.',
    'NEVER approve the lecturer yourself — only emit a pre-screening recommendation for a human admin.',
    'Respond strictly with a JSON object matching:',
    '{"ai_screening_status": "ready_for_approval" | "needs_review" | "flagged", "ai_screening_score": 0, "ai_screening_summary": ["bullet 1", "bullet 2", "bullet 3"]}',
    'Include 2 to 3 concise, factual bullet points (no markdown asterisks or headers).',
  ].join('\n');

  const userPrompt = [
    `Name: ${String(input.full_name ?? '').trim()}`,
    `Email Domain: ${domain}`,
    `Institution: ${input.is_self_employed ? 'Self-Employed' : String(input.institution_name ?? '').trim()}`,
    `Department: ${String(input.department ?? '').trim()}`,
    `Program: ${String(input.program_name ?? '').trim()}`,
    `Courses Taught: ${courses.join(', ')}`,
    `Qualifications: ${String(input.qualifications ?? '').trim()}`,
    `Specialization: ${String(input.specialization ?? '').trim()}`,
    `Experience Summary: ${String(input.teaching_experience_summary ?? '').trim()}`,
    `Bio (${String(input.bio ?? '').trim().length} chars): ${String(input.bio ?? '').trim().slice(0, 800)}`,
    `Rate (ZMW): ${String(input.session_rate_zmw ?? '')}`,
    `Teaching Mode: ${String(input.teaching_mode ?? '')}`,
    `Availability: ${normalizeAvailabilityText(input.availability)}`,
    `Verification Proof Attached: ${input.qualification_doc_url ? 'Yes' : 'No'}`,
    options?.duplicateMatchFound
      ? `Duplicate Alert: ${options.duplicateReason || 'Matching existing profile detected.'}`
      : 'Duplicate Alert: None',
  ].join('\n');

  const fetchFn = options?.fetchImpl ?? fetch;

  const tryParseResult = (text: string): AiScreeningResult | null => {
    const parsed = extractJsonObject(text);
    if (!parsed) return null;
    const rawScore = Number(parsed.ai_screening_score);
    let score = Number.isFinite(rawScore)
      ? Math.max(0, Math.min(100, Math.round(rawScore)))
      : baseline.ai_screening_score;
    let status = normalizeAiStatus(parsed.ai_screening_status, baseline.ai_screening_status);

    // Preserve hard duplicate flag guardrail regardless of LLM output
    if (options?.duplicateMatchFound) {
      status = 'flagged';
      score = Math.min(score, 40);
    }

    const bullets = normalizeBullets(parsed.ai_screening_summary, baseline.ai_screening_summary);
    return {
      ai_screening_status: status,
      ai_screening_summary: bullets,
      ai_screening_score: score,
      screened_at: new Date().toISOString(),
    };
  };

  if (groqKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SCREENING_TIMEOUT_MS);
    try {
      const res = await fetchFn('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: options?.groqModel || 'llama-3.1-8b-instant',
          temperature: 0.1,
          max_tokens: 400,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (res.ok) {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = json.choices?.[0]?.message?.content ?? '';
        const screened = tryParseResult(content);
        if (screened) return screened;
      }
    } catch {
      // Fall through to Gemini / deterministic baseline
    } finally {
      clearTimeout(timer);
    }
  }

  if (geminiKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SCREENING_TIMEOUT_MS);
    try {
      const model = options?.geminiModel || 'gemini-3.5-flash-lite';
      const res = await fetchFn(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 400,
              responseMimeType: 'application/json',
            },
          }),
          signal: controller.signal,
        }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const content = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        const screened = tryParseResult(content);
        if (screened) return screened;
      }
    } catch {
      // Fall through to deterministic baseline
    } finally {
      clearTimeout(timer);
    }
  }

  return baseline;
}
