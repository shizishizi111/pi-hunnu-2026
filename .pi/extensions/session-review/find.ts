import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { parseSessionBranch, type ReviewItem, type ReviewRole, type SessionReviewData } from "./parser.ts";

export interface FindQuery {
	keyword: string;
	roles: ReviewRole[];
	rawArgs: string;
}

export type ParseFindArgsResult =
	| { ok: true; query: FindQuery }
	| { ok: false; error: string; usage: string };

export interface FindOptions {
	contextChars?: number;
	maxDisplay?: number;
}

export interface FindMatch {
	item: ReviewItem;
	occurrences: number;
	snippet: string;
	matchedToolNameOnly: boolean;
}

export interface FindResult {
	query: FindQuery;
	scannedItems: number;
	totalMatches: number;
	totalOccurrences: number;
	displayedMatches: FindMatch[];
	truncatedCount: number;
}

export const FIND_USAGE =
	"Usage: /find [--user|--assistant|--tool] <keyword>（含空格关键词可用引号包裹，例如 /find --tool \"slash commands\"）";

export const DEFAULT_CONTEXT_CHARS = 36;
export const DEFAULT_MAX_DISPLAY = 10;

const ROLE_FLAG_MAP: Record<string, ReviewRole> = {
	"--user": "user",
	"--assistant": "assistant",
	"--tool": "tool",
};

interface Token {
	value: string;
	quoted: boolean;
}

type TokenizeResult = { ok: true; tokens: Token[] } | { ok: false; error: string };

/**
 * Tokenize raw command arguments while respecting single/double quotes and backslash escapes.
 */
function tokenizeFindArgs(rawArgs: string): TokenizeResult {
	const tokens: Token[] = [];
	let current = "";
	let inQuote: '"' | "'" | null = null;
	let hasToken = false;
	let wasQuoted = false;

	for (let i = 0; i < rawArgs.length; i += 1) {
		const ch = rawArgs[i];

		if (inQuote !== null) {
			if (ch === "\\" && i + 1 < rawArgs.length) {
				const next = rawArgs[i + 1];
				if (next === inQuote || next === "\\") {
					current += next;
					i += 1;
					continue;
				}
			}
			if (ch === inQuote) {
				inQuote = null;
				continue;
			}
			current += ch;
			continue;
		}

		if (ch === '"' || ch === "'") {
			inQuote = ch;
			hasToken = true;
			wasQuoted = true;
			continue;
		}

		if (/\s/.test(ch)) {
			if (hasToken) {
				tokens.push({ value: current, quoted: wasQuoted });
				current = "";
				hasToken = false;
				wasQuoted = false;
			}
			continue;
		}

		current += ch;
		hasToken = true;
	}

	if (inQuote !== null) {
		return { ok: false, error: `参数中存在未闭合的引号（${inQuote}）。` };
	}

	if (hasToken) {
		tokens.push({ value: current, quoted: wasQuoted });
	}

	return { ok: true, tokens };
}

/**
 * Parse `/find [--user|--assistant|--tool] <keyword>` arguments.
 * Supports role flags before/after the keyword, `--` end-of-options marker,
 * and quoted keywords containing whitespace.
 */
export function parseFindArgs(rawArgs: string): ParseFindArgsResult {
	const trimmed = rawArgs.trim();
	if (!trimmed) {
		return { ok: false, error: "缺少检索关键词。", usage: FIND_USAGE };
	}

	const tokenized = tokenizeFindArgs(trimmed);
	if (!tokenized.ok) {
		return { ok: false, error: tokenized.error, usage: FIND_USAGE };
	}

	const roles: ReviewRole[] = [];
	const keywordParts: string[] = [];
	let optionsEnded = false;

	for (const token of tokenized.tokens) {
		if (!optionsEnded && !token.quoted && token.value === "--") {
			optionsEnded = true;
			continue;
		}

		if (!optionsEnded && !token.quoted && token.value.startsWith("--")) {
			const lower = token.value.toLowerCase();
			const mappedRole = ROLE_FLAG_MAP[lower];
			if (!mappedRole) {
				return {
					ok: false,
					error: `不支持的选项「${token.value}」，仅支持 --user、--assistant、--tool。`,
					usage: FIND_USAGE,
				};
			}
			if (!roles.includes(mappedRole)) {
				roles.push(mappedRole);
			}
			continue;
		}

		keywordParts.push(token.value);
	}

	const keyword = keywordParts.join(" ").trim();
	if (!keyword) {
		return { ok: false, error: "缺少检索关键词。", usage: FIND_USAGE };
	}

	return {
		ok: true,
		query: {
			keyword,
			roles,
			rawArgs: trimmed,
		},
	};
}

/** Normalize multi-line whitespace into single spaces for compact TUI snippet display. */
export function normalizeWhitespace(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/** Count non-overlapping case-insensitive occurrences of `needle` inside `haystack`. */
function countOccurrences(haystackLower: string, needleLower: string): { count: number; firstIndex: number } {
	if (!needleLower) return { count: 0, firstIndex: -1 };
	let count = 0;
	let firstIndex = -1;
	let pos = 0;
	while (pos <= haystackLower.length - needleLower.length) {
		const idx = haystackLower.indexOf(needleLower, pos);
		if (idx === -1) break;
		if (firstIndex === -1) firstIndex = idx;
		count += 1;
		pos = idx + needleLower.length;
	}
	return { count, firstIndex };
}

/**
 * Extract a single-line context snippet around the matched keyword with `【...】` highlighting.
 */
export function buildContextSnippet(
	normalizedText: string,
	matchIndex: number,
	matchLength: number,
	contextChars: number = DEFAULT_CONTEXT_CHARS,
): string {
	const safeContext = Math.max(8, contextChars);
	const start = Math.max(0, matchIndex - safeContext);
	const end = Math.min(normalizedText.length, matchIndex + matchLength + safeContext);

	const before = normalizedText.slice(start, matchIndex);
	const matched = normalizedText.slice(matchIndex, matchIndex + matchLength);
	const after = normalizedText.slice(matchIndex + matchLength, end);

	const prefix = start > 0 ? "..." : "";
	const suffix = end < normalizedText.length ? "..." : "";
	return `${prefix}${before}【${matched}】${after}${suffix}`;
}

/**
 * Search parsed session items using case-insensitive substring matching and optional role filters.
 */
export function searchSessionReview(
	data: SessionReviewData,
	query: FindQuery,
	options: FindOptions = {},
): FindResult {
	const contextChars = options.contextChars ?? DEFAULT_CONTEXT_CHARS;
	const maxDisplay = Math.max(1, options.maxDisplay ?? DEFAULT_MAX_DISPLAY);
	const normalizedKeyword = normalizeWhitespace(query.keyword);
	const keywordLower = normalizedKeyword.toLowerCase();
	const roleFilter = query.roles.length > 0 ? new Set<ReviewRole>(query.roles) : null;

	const matches: FindMatch[] = [];
	let scannedItems = 0;
	let totalOccurrences = 0;

	for (const item of data.items) {
		if (roleFilter && !roleFilter.has(item.role)) {
			continue;
		}
		scannedItems += 1;

		const normalizedText = normalizeWhitespace(item.text);
		const textHit = countOccurrences(normalizedText.toLowerCase(), keywordLower);

		if (textHit.count > 0) {
			totalOccurrences += textHit.count;
			matches.push({
				item,
				occurrences: textHit.count,
				snippet: buildContextSnippet(normalizedText, textHit.firstIndex, normalizedKeyword.length, contextChars),
				matchedToolNameOnly: false,
			});
			continue;
		}

		// Also allow matching tool name (e.g., `/find --tool read`) even when body text does not repeat it.
		if (item.role === "tool" && item.toolName) {
			const normalizedToolName = normalizeWhitespace(item.toolName);
			const toolHit = countOccurrences(normalizedToolName.toLowerCase(), keywordLower);
			if (toolHit.count > 0) {
				totalOccurrences += toolHit.count;
				const preview =
					normalizedText.length > contextChars * 2
						? `${normalizedText.slice(0, contextChars * 2)}...`
						: normalizedText;
				const highlightedName = buildContextSnippet(
					normalizedToolName,
					toolHit.firstIndex,
					normalizedKeyword.length,
					contextChars,
				);
				matches.push({
					item,
					occurrences: toolHit.count,
					snippet: preview ? `${highlightedName}: ${preview}` : highlightedName,
					matchedToolNameOnly: true,
				});
			}
		}
	}

	const displayedMatches = matches.slice(0, maxDisplay);
	return {
		query,
		scannedItems,
		totalMatches: matches.length,
		totalOccurrences,
		displayedMatches,
		truncatedCount: Math.max(0, matches.length - displayedMatches.length),
	};
}

function formatRoleScope(roles: ReviewRole[]): string {
	return roles.length > 0 ? roles.join(",") : "all";
}

function formatItemBadge(item: ReviewItem): string {
	if (item.role !== "tool") {
		return `Turn ${item.turn} | ${item.role}`;
	}
	const name = item.toolName || "tool";
	const kind = item.toolKind ? `(${item.toolKind})` : "";
	const err = item.isError ? " [error]" : "";
	return `Turn ${item.turn} | tool:${name}${kind}${err}`;
}

/** Format search results for TUI notification or headless console output. */
export function formatFindResult(result: FindResult): string {
	const scope = formatRoleScope(result.query.roles);
	if (result.totalMatches === 0) {
		return `/find "${result.query.keyword}" [${scope}]：未找到匹配记录（0 条命中，已扫描 ${result.scannedItems} 条条目）。`;
	}

	const header =
		result.truncatedCount > 0
			? `/find "${result.query.keyword}" [${scope}]：共命中 ${result.totalMatches} 条记录（${result.totalOccurrences} 处出现，展示前 ${result.displayedMatches.length} 条）`
			: `/find "${result.query.keyword}" [${scope}]：共命中 ${result.totalMatches} 条记录（${result.totalOccurrences} 处出现）`;

	const lines = [header];
	for (let i = 0; i < result.displayedMatches.length; i += 1) {
		const hit = result.displayedMatches[i];
		const badge = formatItemBadge(hit.item);
		const occSuffix = hit.occurrences > 1 ? ` (×${hit.occurrences})` : "";
		lines.push(`${i + 1}. [${badge}]${occSuffix} ${hit.snippet}`);
	}

	if (result.truncatedCount > 0) {
		lines.push(
			`... 其余 ${result.truncatedCount} 条命中已省略，共 ${result.totalMatches} 条（可使用 --user / --assistant / --tool 缩小范围）。`,
		);
	}

	return lines.join("\n");
}

/** Provide tab-completion candidates for `/find` role flags. */
export function getFindArgumentCompletions(
	prefix: string,
): Array<{ value: string; label: string; description: string }> | null {
	const flags = [
		{ value: "--user ", label: "--user", description: "仅检索用户消息 (user)" },
		{ value: "--assistant ", label: "--assistant", description: "仅检索助手回复 (assistant)" },
		{ value: "--tool ", label: "--tool", description: "仅检索工具调用与结果 (tool)" },
	];
	const trimmed = prefix.trimStart().toLowerCase();
	if (!trimmed || trimmed.startsWith("-")) {
		const filtered = flags.filter((f) => f.value.trim().startsWith(trimmed));
		return filtered.length > 0 ? filtered : null;
	}
	return null;
}

export type NotifyFn = (ctx: ExtensionCommandContext, message: string, level?: "info" | "warning" | "error") => void;

/** Execute `/find` locally without triggering any LLM request. */
export function executeFindCommand(
	rawArgs: string,
	ctx: ExtensionCommandContext,
	notify: NotifyFn,
	options?: FindOptions,
): FindResult | null {
	const parsedArgs = parseFindArgs(rawArgs);
	if (!parsedArgs.ok) {
		notify(ctx, `/find: ${parsedArgs.error}\n${parsedArgs.usage}`, "warning");
		return null;
	}

	const data = parseSessionBranch(ctx.sessionManager);
	if (data.isEmpty) {
		notify(ctx, "/find: 当前会话暂无可检索消息（0 turns）。", "warning");
		return null;
	}

	const result = searchSessionReview(data, parsedArgs.query, options);
	notify(ctx, formatFindResult(result), "info");
	return result;
}
