import type { ReviewItem, SessionReviewData } from "./parser.ts";

export interface RedactRule {
	name: string;
	pattern: RegExp;
	replace: (...args: string[]) => string;
}

export interface RedactResult {
	text: string;
	replacements: number;
	matchedRules: string[];
}

export interface SessionRedactResult {
	data: SessionReviewData;
	totalReplacements: number;
	matchedRules: string[];
}

const REDACTED_MARKER = "[REDACTED]";

/**
 * Default credential redaction rules for session exports and review summaries.
 * Each pattern uses global matching and resets cleanly via replace().
 */
export const DEFAULT_REDACT_RULES: readonly RedactRule[] = [
	{
		name: "kv-secret",
		pattern:
			/\b((?:OPENAI|DEEPSEEK|ANTHROPIC|GITHUB|GH|API|ACCESS|SECRET|AUTH|PRIVATE|CLIENT|WEBHOOK)[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASS)|API_KEY|ACCESS_KEY|SECRET_KEY|AUTH_TOKEN|ACCESS_TOKEN|REFRESH_TOKEN|PRIVATE_KEY|PASSWORD)\b(\s*[:=]\s*)(["']?)(?!\[REDACTED\])([A-Za-z0-9._~+/=-]{8,})\3/gi,
		replace: (_match, key, sep, quote) => `${key}${sep}${quote}${REDACTED_MARKER}${quote}`,
	},
	{
		name: "bearer-token",
		pattern: /\b(Bearer)(\s+)(?!\[REDACTED\])([A-Za-z0-9._~+/=-]{8,})/gi,
		replace: (_match, scheme, space) => `${scheme}${space}${REDACTED_MARKER}`,
	},
	{
		name: "github-token",
		pattern: /\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{16,})\b/g,
		replace: () => REDACTED_MARKER,
	},
	{
		name: "sk-api-key",
		pattern: /\bsk-(?:proj-|ant-|live-|test-|demo-)?[A-Za-z0-9_-]{12,}\b/g,
		replace: () => REDACTED_MARKER,
	},
];

/** Redact sensitive tokens/secrets in a string without altering surrounding prose. */
export function redactSensitiveText(input: string, rules: readonly RedactRule[] = DEFAULT_REDACT_RULES): RedactResult {
	if (!input) {
		return { text: input, replacements: 0, matchedRules: [] };
	}

	let current = input;
	let replacements = 0;
	const matchedSet = new Set<string>();

	for (const rule of rules) {
		const flags = rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`;
		const re = new RegExp(rule.pattern.source, flags);
		let ruleHits = 0;
		current = current.replace(re, (...args) => {
			ruleHits += 1;
			return rule.replace(...(args as string[]));
		});
		if (ruleHits > 0) {
			replacements += ruleHits;
			matchedSet.add(rule.name);
		}
	}

	return {
		text: current,
		replacements,
		matchedRules: Array.from(matchedSet),
	};
}

/** Return a redacted copy of SessionReviewData along with total replacement count. */
export function redactSessionReviewData(
	data: SessionReviewData,
	rules: readonly RedactRule[] = DEFAULT_REDACT_RULES,
): SessionRedactResult {
	let totalReplacements = 0;
	const matchedSet = new Set<string>();

	const items: ReviewItem[] = data.items.map((item) => {
		const res = redactSensitiveText(item.text, rules);
		totalReplacements += res.replacements;
		for (const r of res.matchedRules) matchedSet.add(r);
		return res.replacements > 0 ? { ...item, text: res.text } : { ...item };
	});

	let sessionName = data.meta.sessionName;
	if (sessionName) {
		const nameRes = redactSensitiveText(sessionName, rules);
		if (nameRes.replacements > 0) {
			sessionName = nameRes.text;
			totalReplacements += nameRes.replacements;
			for (const r of nameRes.matchedRules) matchedSet.add(r);
		}
	}

	return {
		data: {
			meta: { ...data.meta, sessionName },
			stats: { ...data.stats },
			items,
			isEmpty: data.isEmpty,
		},
		totalReplacements,
		matchedRules: Array.from(matchedSet),
	};
}
