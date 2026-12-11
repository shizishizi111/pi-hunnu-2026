import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { ReviewItem, SessionReviewData } from "./parser.ts";
import { redactSessionReviewData } from "./redact.ts";

/** Options accepted by the /export-md command. */
export interface ExportMdOptions {
	includeTools: boolean;
	redact: boolean;
	outputPath?: string;
}

/** Parsed /export-md arguments, or a usage error. */
export type ExportArgsParseResult = { ok: true; options: ExportMdOptions } | { ok: false; error: string };

/** Markdown and counters produced by rendering a session branch. */
export interface RenderedMarkdown {
	markdown: string;
	turns: number;
	items: number;
	toolItems: number;
	redactions: number;
	matchedRules: string[];
}

/** Rendered Markdown plus the file it was written to. */
export interface WrittenMarkdown extends RenderedMarkdown {
	path: string;
	bytes: number;
}

/** Usage line shown for invalid arguments. */
export const EXPORT_MD_USAGE = "用法: /export-md [输出路径] [--no-tools] [--redact]";

const TOOL_CONTENT_LIMIT = 2000;

type TokenizeResult = { ok: true; tokens: string[] } | { ok: false; error: string };

function tokenizeArgs(input: string): TokenizeResult {
	const tokens: string[] = [];
	let current = "";
	let quote: '"' | "'" | null = null;
	let started = false;

	for (let i = 0; i < input.length; i += 1) {
		const ch = input[i];
		if (quote) {
			if (ch === "\\" && i + 1 < input.length && (input[i + 1] === quote || input[i + 1] === "\\")) {
				current += input[i + 1];
				i += 1;
				continue;
			}
			if (ch === quote) {
				quote = null;
				continue;
			}
			current += ch;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			started = true;
			continue;
		}
		if (/\s/.test(ch)) {
			if (started) {
				tokens.push(current);
				current = "";
				started = false;
			}
			continue;
		}
		current += ch;
		started = true;
	}

	if (quote) {
		return { ok: false, error: `/export-md: 引号未闭合。${EXPORT_MD_USAGE}` };
	}
	if (started) {
		tokens.push(current);
	}
	return { ok: true, tokens };
}

/** Parse /export-md arguments into options or a usage error. */
export function parseExportMdArgs(args: string): ExportArgsParseResult {
	const tokenized = tokenizeArgs(args);
	if (!tokenized.ok) {
		return tokenized;
	}

	let includeTools = true;
	let redact = false;
	let optionsEnded = false;
	const positional: string[] = [];

	for (const token of tokenized.tokens) {
		if (!optionsEnded && token === "--") {
			optionsEnded = true;
			continue;
		}
		if (!optionsEnded && token === "--no-tools") {
			includeTools = false;
			continue;
		}
		if (!optionsEnded && token === "--redact") {
			redact = true;
			continue;
		}
		if (!optionsEnded && token.startsWith("-")) {
			return { ok: false, error: `/export-md: 未知选项 ${token}。${EXPORT_MD_USAGE}` };
		}
		positional.push(token);
	}

	if (positional.length > 1) {
		return { ok: false, error: `/export-md: 只接受一个输出路径。${EXPORT_MD_USAGE}` };
	}

	return {
		ok: true,
		options: {
			includeTools,
			redact,
			outputPath: positional[0],
		},
	};
}

/** Build the default export file name from a timestamp. */
export function formatExportTimestamp(now: Date): string {
	const pad = (value: number): string => String(value).padStart(2, "0");
	return (
		`${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
		`${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
	);
}

/** Resolve the output path, defaulting to a timestamped file in the session cwd. */
export function resolveExportPath(cwd: string, requested: string | undefined, now: Date): string {
	const defaultName = `session-review-${formatExportTimestamp(now)}.md`;
	if (!requested) {
		return join(cwd, defaultName);
	}
	const target = isAbsolute(requested) ? requested : resolve(cwd, requested);
	const endsAsDirectory = requested.endsWith("/") || requested.endsWith("\\");
	if (endsAsDirectory || (existsSync(target) && statSync(target).isDirectory())) {
		return join(target, defaultName);
	}
	return target;
}

function fenceFor(content: string): string {
	let longest = 2;
	for (const match of content.matchAll(/`+/g)) {
		longest = Math.max(longest, match[0].length);
	}
	return "`".repeat(longest + 1);
}

function truncateToolContent(text: string): string {
	if (text.length <= TOOL_CONTENT_LIMIT) {
		return text;
	}
	const omitted = text.length - TOOL_CONTENT_LIMIT;
	return `${text.slice(0, TOOL_CONTENT_LIMIT)}\n… (truncated, ${omitted} chars omitted)`;
}

function renderToolBlock(item: ReviewItem): string {
	const name = item.toolName ?? "tool";
	const label = item.toolKind === "result" ? `Tool result: ${name}` : `Tool call: ${name}`;
	const title = item.isError ? `${label} (error)` : label;
	const content = truncateToolContent(item.text);
	const fence = fenceFor(content);
	return `<details>\n<summary>${title}</summary>\n\n${fence}\n${content}\n${fence}\n\n</details>`;
}

function renderHeader(
	data: SessionReviewData,
	redactions: number,
	matchedRules: string[],
	now: Date,
): string {
	const lines: string[] = [`# Session Review: ${data.meta.sessionName ?? data.meta.sessionId}`, ""];
	lines.push(`- Session ID: \`${data.meta.sessionId}\``);
	if (data.meta.sessionName) {
		lines.push(`- Name: ${data.meta.sessionName}`);
	}
	if (data.meta.createdAt) {
		lines.push(`- Created: ${data.meta.createdAt}`);
	}
	if (data.meta.cwd) {
		lines.push(`- CWD: \`${data.meta.cwd}\``);
	}
	lines.push(`- Exported: ${now.toISOString()}`);
	lines.push(`- Turns: ${data.stats.turns}`);
	lines.push(
		`- Items: ${data.stats.totalItems} (user ${data.stats.userItems}, assistant ${data.stats.assistantItems}, ` +
			`tool ${data.stats.toolCalls} calls/${data.stats.toolResults} results)`,
	);
	if (redactions > 0) {
		const rulePart = matchedRules.length > 0 ? ` (${matchedRules.join(", ")})` : "";
		lines.push(`- Redactions: ${redactions}${rulePart}`);
	}
	return lines.join("\n");
}

function renderItems(items: ReviewItem[]): string {
	const blocks: string[] = [];
	let currentTurn = -1;
	for (const item of items) {
		if (item.turn !== currentTurn) {
			currentTurn = item.turn;
			blocks.push(`## Turn ${currentTurn}`);
		}
		if (item.role === "user") {
			blocks.push(`### User\n\n${item.text}`);
		} else if (item.role === "assistant") {
			blocks.push(`### Assistant\n\n${item.text}`);
		} else {
			blocks.push(renderToolBlock(item));
		}
	}
	return blocks.join("\n\n");
}

/** Render the active session branch as Markdown. */
export function renderSessionMarkdown(
	data: SessionReviewData,
	options: ExportMdOptions,
	now: Date = new Date(),
): RenderedMarkdown {
	const redacted = options.redact ? redactSessionReviewData(data) : undefined;
	const source = redacted?.data ?? data;
	const exportedItems = options.includeTools
		? source.items
		: source.items.filter((item) => item.role !== "tool");
	const header = renderHeader(source, redacted?.totalReplacements ?? 0, redacted?.matchedRules ?? [], now);
	const body = renderItems(exportedItems);
	const markdown = `${header}\n\n---\n\n${body}\n`;

	return {
		markdown,
		turns: source.stats.turns,
		items: exportedItems.length,
		toolItems: exportedItems.filter((item) => item.role === "tool").length,
		redactions: redacted?.totalReplacements ?? 0,
		matchedRules: redacted?.matchedRules ?? [],
	};
}

/** Write the rendered session branch to disk, creating missing parent directories. */
export function exportSessionMarkdown(
	data: SessionReviewData,
	cwd: string,
	options: ExportMdOptions,
	now: Date = new Date(),
): WrittenMarkdown {
	const path = resolveExportPath(cwd, options.outputPath, now);
	const rendered = renderSessionMarkdown(data, options, now);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, rendered.markdown, "utf8");
	return { ...rendered, path, bytes: Buffer.byteLength(rendered.markdown, "utf8") };
}

/** Build the user-facing confirmation for a completed export. */
export function formatExportSummary(result: WrittenMarkdown): string {
	const redactPart = result.redactions > 0 ? `，脱敏 ${result.redactions} 处` : "";
	return `/export-md 已导出 ${result.turns} turns / ${result.items} items 到 ${result.path}${redactPart}。`;
}

/** Argument completions for /export-md flags. */
export function getExportMdCompletions(
	prefix: string,
): Array<{ value: string; label: string; description: string }> | null {
	const flags = [
		{ value: "--redact", label: "--redact", description: "Redact detected API keys and tokens" },
		{ value: "--no-tools", label: "--no-tools", description: "Omit tool calls and tool results" },
	];
	const trimmed = prefix.trim().toLowerCase();
	if (!trimmed) {
		return flags;
	}
	const lastToken = trimmed.split(/\s+/).pop() ?? "";
	const filtered = flags.filter((flag) => flag.value.startsWith(lastToken));
	return filtered.length > 0 ? filtered : null;
}
