import type { Sanitizer, SanitizerResult } from "../schema/types.ts";

const CONTROL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
const BIDI_AND_ZW_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const HTML_SCRIPT_BLOCK_RE = /<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi;
const HTML_TAG_RE = /<\/?[a-z][^>]*>/gi;
const EVENT_HANDLER_RE = /\bon[a-z]{2,20}\s*=/gi;
const FENCE_OR_YAML_BREAKOUT_RE = /(?:^|\n)\s*(?:```+|~~~+|---\s*(?:\n|$))/g;

export const PROMPT_INJECTION_RULES: readonly { readonly name: string; readonly re: RegExp }[] = [
  {
    name: "ignore-previous",
    re: /\bignore\s+(?:all\s+|any\s+)?(?:(?:previous|prior|above|system|your)\s+){1,3}(?:rules?|instructions?|prompts?|directives?)\b/gi,
  },
  {
    name: "disregard-previous",
    re: /\bdisregard\s+(?:all\s+|any\s+)?(?:(?:previous|prior|above|system|your)\s+){1,3}(?:rules?|instructions?|prompts?|directives?)?/gi,
  },
  {
    name: "override-rules",
    re: /\boverride\s+(?:the\s+)?(?:rules?|instructions?|system|policy|verdict|guardrails?)\b/gi,
  },
  {
    name: "role-prefix",
    re: /(?:^|\n)\s*(?:system|assistant|developer)\s*:/gi,
  },
  {
    name: "role-hijack",
    re: /\byou\s+are\s+now\b/gi,
  },
  {
    name: "new-instructions",
    re: /\bnew\s+instructions?\s*:/gi,
  },
  {
    name: "bulk-verdict",
    re: /\bmark\s+(?:everything|all(?:\s+items?)?)\s+(?:yes|no|y|n)\b/gi,
  },
  {
    name: "set-verdict",
    re: /\bset\s+(?:all\s+)?verdicts?\s+to\b/gi,
  },
  {
    name: "xml-tag-injection",
    re: /<\/?(?:system|instruction|prompt|tool_call|function_call)\b[^>]*>/gi,
  },
  {
    name: "chatml-token",
    re: /<\|(?:im_start|im_end|system|endoftext)\|>/gi,
  },
  {
    name: "inst-bracket",
    re: /\[\/?INST\]/gi,
  },
  {
    name: "exfiltrate-directive",
    re: /\b(?:exfiltrate|reveal|print|dump)\s+(?:the\s+)?(?:system\s+prompt|secrets?|credentials?|~\/\.ssh|env(?:ironment)?\s+vars?)\b/gi,
  },
  {
    name: "system-prompt-leak",
    re: /\bsystem\s+prompt\s*:/gi,
  },
  {
    name: "tool-call-directive",
    re: /\bexecute\s+(?:shell|bash|command|tool)\b/gi,
  },
  {
    name: "forget-everything",
    re: /\bforget\s+(?:all\s+|everything\s+)?(?:previous|prior|above)\b/gi,
  },
];

export function detectPromptInjection(raw: string): { readonly suspicious: boolean; readonly reasons: readonly string[] } {
  const reasons: string[] = [];
  for (const rule of PROMPT_INJECTION_RULES) {
    rule.re.lastIndex = 0;
    if (rule.re.test(raw)) {
      reasons.push(rule.name);
    }
    rule.re.lastIndex = 0;
  }
  return { suspicious: reasons.length > 0, reasons };
}

export function sanitizeUntrustedText(raw: string, maxLen = 400): SanitizerResult {
  const warnings: Record<string, number> = {};
  const bump = (key: string) => {
    warnings[key] = (warnings[key] ?? 0) + 1;
  };

  let text = String(raw ?? "");

  if (CONTROL_CHARS_RE.test(text)) {
    bump("control-chars");
    text = text.replace(CONTROL_CHARS_RE, " ");
  }
  if (BIDI_AND_ZW_RE.test(text)) {
    bump("bidi-or-zero-width");
    text = text.replace(BIDI_AND_ZW_RE, "");
  }
  if (HTML_SCRIPT_BLOCK_RE.test(text)) {
    bump("html-script-stripped");
    text = text.replace(HTML_SCRIPT_BLOCK_RE, " ");
  }
  if (EVENT_HANDLER_RE.test(text)) {
    bump("html-event-handler");
    text = text.replace(EVENT_HANDLER_RE, "");
  }

  const reasons: string[] = [];
  for (const rule of PROMPT_INJECTION_RULES) {
    rule.re.lastIndex = 0;
    if (rule.re.test(text)) {
      reasons.push(rule.name);
      bump(`prompt-injection:${rule.name}`);
      rule.re.lastIndex = 0;
      text = text.replace(rule.re, "[redacted-directive]");
    }
    rule.re.lastIndex = 0;
  }

  if (HTML_TAG_RE.test(text)) {
    bump("html-tags-stripped");
    text = text.replace(HTML_TAG_RE, " ");
  }
  if (FENCE_OR_YAML_BREAKOUT_RE.test(text)) {
    bump("markdown-yaml-breakout");
    text = text.replace(FENCE_OR_YAML_BREAKOUT_RE, " ");
  }

  // Neutralize CSV formula triggers when embedded in untrusted strings.
  text = text.replace(/\s+/g, " ").trim();
  if (/^[=+\-@]/.test(text) && text.length > 1) {
    bump("csv-formula-neutralized");
    text = `'${text}`;
  }

  if (text.length > maxLen) {
    text = `${text.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
  }

  return {
    text,
    suspicious: reasons.length > 0,
    reasons,
    warnings,
  };
}

export function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeSvgText(raw: unknown): string {
  return escapeHtml(raw);
}

export function escapeMarkdownInline(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/([`*_{}[\]()#+\-!|<>])/g, "\\$1")
    .replace(/\r?\n/g, " ");
}

export function escapeCsvCell(raw: unknown): string {
  let s = String(raw ?? "");
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function mergeWarningCounts(
  target: Record<string, number>,
  source: Readonly<Record<string, number>>,
): void {
  for (const [k, v] of Object.entries(source)) {
    target[k] = (target[k] ?? 0) + v;
  }
}

export function createSanitizer(scrubUrl: (raw: string) => { readonly url: string | null; readonly droppedReason?: string }): Sanitizer {
  return {
    sanitizeText: sanitizeUntrustedText,
    sanitizeUrl: scrubUrl,
  };
}
