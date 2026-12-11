import type { ExtensionCommandContext, SessionEntry, SessionHeader } from "@earendil-works/pi-coding-agent";

export type ReviewRole = "user" | "assistant" | "tool";
export type ReviewToolKind = "call" | "result";

export interface ReviewItem {
	index: number;
	entryId: string;
	turn: number;
	role: ReviewRole;
	timestamp: string;
	text: string;
	toolName?: string;
	toolCallId?: string;
	toolKind?: ReviewToolKind;
	isError?: boolean;
}

export interface SessionReviewMeta {
	sessionId: string;
	sessionName?: string;
	sessionFile?: string;
	cwd: string;
	createdAt?: string;
	version?: number;
}

export interface SessionReviewStats {
	turns: number;
	totalItems: number;
	userItems: number;
	assistantItems: number;
	toolItems: number;
	toolCalls: number;
	toolResults: number;
	toolErrors: number;
}

export interface SessionReviewData {
	meta: SessionReviewMeta;
	stats: SessionReviewStats;
	items: ReviewItem[];
	isEmpty: boolean;
}

/**
 * Minimal read-only session interface required by the parser.
 * Structurally compatible with Pi's ReadonlySessionManager and test stubs.
 */
export type SessionBranchReader = Pick<
	ExtensionCommandContext["sessionManager"],
	"getBranch" | "getHeader" | "getSessionId" | "getSessionName" | "getCwd" | "getSessionFile"
>;

interface TextBlockLike {
	type?: unknown;
	text?: unknown;
}

interface ToolCallBlockLike {
	type?: unknown;
	id?: unknown;
	name?: unknown;
	arguments?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/** Extract plain text from Pi message content (string or content block array), omitting thinking blocks. */
export function extractTextContent(content: unknown): string {
	if (typeof content === "string") {
		return content.trim();
	}
	if (!Array.isArray(content)) {
		return "";
	}
	const parts: string[] = [];
	for (const block of content) {
		if (!isRecord(block)) continue;
		const textBlock = block as TextBlockLike;
		if (textBlock.type === "text" && typeof textBlock.text === "string") {
			const trimmed = textBlock.text.trim();
			if (trimmed) parts.push(trimmed);
		} else if (textBlock.type === "image") {
			parts.push("[image]");
		}
	}
	return parts.join("\n\n");
}

/** Format tool call arguments deterministically for display, search, and Markdown export. */
export function formatToolArguments(args: unknown): string {
	if (args === undefined || args === null) {
		return "";
	}
	if (typeof args === "string") {
		return args;
	}
	try {
		return JSON.stringify(args, null, 2);
	} catch {
		return String(args);
	}
}

function collectToolCalls(content: unknown): Array<{ id?: string; name: string; argsText: string }> {
	if (!Array.isArray(content)) {
		return [];
	}
	const calls: Array<{ id?: string; name: string; argsText: string }> = [];
	for (const block of content) {
		if (!isRecord(block)) continue;
		const callBlock = block as ToolCallBlockLike;
		if (callBlock.type !== "toolCall") continue;
		const name = typeof callBlock.name === "string" && callBlock.name ? callBlock.name : "unknown_tool";
		const id = typeof callBlock.id === "string" && callBlock.id ? callBlock.id : undefined;
		calls.push({
			id,
			name,
			argsText: formatToolArguments(callBlock.arguments),
		});
	}
	return calls;
}

function buildMeta(sessionManager: SessionBranchReader): SessionReviewMeta {
	const header: SessionHeader | null = sessionManager.getHeader();
	const sessionName = sessionManager.getSessionName();
	const sessionFile = sessionManager.getSessionFile();
	return {
		sessionId: sessionManager.getSessionId() || header?.id || "unknown",
		sessionName: sessionName || undefined,
		sessionFile: sessionFile || undefined,
		cwd: sessionManager.getCwd() || header?.cwd || "",
		createdAt: header?.timestamp || undefined,
		version: header?.version,
	};
}

/**
 * Parse the active session branch into normalized conversation and tool items.
 * Skips system prompts, internal thinking blocks, and non-message bookkeeping entries.
 */
export function parseSessionBranch(sessionManager: SessionBranchReader): SessionReviewData {
	const entries: SessionEntry[] = sessionManager.getBranch();
	const items: ReviewItem[] = [];
	let currentTurn = 0;
	let userItems = 0;
	let assistantItems = 0;
	let toolCalls = 0;
	let toolResults = 0;
	let toolErrors = 0;

	const pushItem = (item: Omit<ReviewItem, "index">): void => {
		items.push({ index: items.length + 1, ...item });
	};

	for (const entry of entries) {
		if (entry.type === "custom_message") {
			const text = extractTextContent(entry.content);
			if (!text) continue;
			currentTurn += 1;
			userItems += 1;
			pushItem({
				entryId: entry.id,
				turn: currentTurn,
				role: "user",
				timestamp: entry.timestamp,
				text,
			});
			continue;
		}

		if (entry.type !== "message") {
			continue;
		}

		const msg = entry.message as unknown as Record<string, unknown>;
		const role = typeof msg.role === "string" ? msg.role : "";
		if (role === "system") {
			continue;
		}

		if (role === "user") {
			const text = extractTextContent(msg.content);
			if (!text) continue;
			currentTurn += 1;
			userItems += 1;
			pushItem({
				entryId: entry.id,
				turn: currentTurn,
				role: "user",
				timestamp: entry.timestamp,
				text,
			});
			continue;
		}

		if (role === "assistant") {
			const text = extractTextContent(msg.content);
			const turn = currentTurn > 0 ? currentTurn : 1;
			if (text) {
				assistantItems += 1;
				pushItem({
					entryId: entry.id,
					turn,
					role: "assistant",
					timestamp: entry.timestamp,
					text,
				});
			}
			for (const call of collectToolCalls(msg.content)) {
				toolCalls += 1;
				pushItem({
					entryId: entry.id,
					turn,
					role: "tool",
					timestamp: entry.timestamp,
					toolName: call.name,
					toolCallId: call.id,
					toolKind: "call",
					text: call.argsText || `(no arguments)`,
				});
			}
			continue;
		}

		if (role === "toolResult") {
			const turn = currentTurn > 0 ? currentTurn : 1;
			const toolName = typeof msg.toolName === "string" && msg.toolName ? msg.toolName : "tool";
			const toolCallId = typeof msg.toolCallId === "string" && msg.toolCallId ? msg.toolCallId : undefined;
			const isError = Boolean(msg.isError);
			const text = extractTextContent(msg.content) || "(empty tool output)";
			toolResults += 1;
			if (isError) toolErrors += 1;
			pushItem({
				entryId: entry.id,
				turn,
				role: "tool",
				timestamp: entry.timestamp,
				toolName,
				toolCallId,
				toolKind: "result",
				isError,
				text,
			});
			continue;
		}

		if (role === "bashExecution") {
			const turn = currentTurn > 0 ? currentTurn : 1;
			const command = typeof msg.command === "string" ? msg.command.trim() : "";
			const output = typeof msg.output === "string" ? msg.output.trim() : "";
			const combined = [command ? `$ ${command}` : "", output].filter(Boolean).join("\n");
			if (!combined) continue;
			toolResults += 1;
			const exitCode = typeof msg.exitCode === "number" ? msg.exitCode : 0;
			const isError = exitCode !== 0 || Boolean(msg.cancelled);
			if (isError) toolErrors += 1;
			pushItem({
				entryId: entry.id,
				turn,
				role: "tool",
				timestamp: entry.timestamp,
				toolName: "bash",
				toolKind: "result",
				isError,
				text: combined,
			});
		}
	}

	const toolItems = toolCalls + toolResults;
	return {
		meta: buildMeta(sessionManager),
		stats: {
			turns: currentTurn,
			totalItems: items.length,
			userItems,
			assistantItems,
			toolItems,
			toolCalls,
			toolResults,
			toolErrors,
		},
		items,
		isEmpty: items.length === 0,
	};
}
