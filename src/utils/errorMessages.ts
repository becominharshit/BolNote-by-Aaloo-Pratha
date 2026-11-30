/**
 * Maps raw upstream API, rate-limit, or timeout errors into concise bilingual worker guidance.
 */
export function formatFriendlySyncError(rawMessage?: string): string {
  const trimmed = (rawMessage ?? '').trim();
  if (!trimmed) {
    return 'AI server busy — tap Retry or Fill Manually / सर्वर व्यस्त है, पुनः प्रयास करें';
  }
  if (/GEMINI_API_KEY not set|key_not_set/i.test(trimmed)) {
    return 'GEMINI_API_KEY not set — tap Fill Manually / कुंजी सेट नहीं है, मैन्युअल भरें';
  }
  if (
    /429|503|502|504|rate.?limit|quota|RESOURCE_EXHAUSTED|UNAVAILABLE|overloaded|high demand|busy|timed? ?out|AbortError|EXTRACTION_FAILED|fetch failed|network|Failed to extract|^\s*\{/i.test(
      trimmed
    )
  ) {
    return 'AI server busy — tap Retry or Fill Manually / सर्वर व्यस्त है, पुनः प्रयास करें';
  }
  return trimmed;
}
