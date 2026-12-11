import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { exportSessionMarkdown, formatExportSummary, getExportMdCompletions, parseExportMdArgs } from "./export-md.ts";
import { executeFindCommand, getFindArgumentCompletions } from "./find.ts";
import { parseSessionBranch, type SessionReviewData } from "./parser.ts";
import { redactSessionReviewData, type SessionRedactResult } from "./redact.ts";

export * from "./parser.ts";
export * from "./redact.ts";
export * from "./export-md.ts";
export * from "./find.ts";

function notifyUser(ctx: ExtensionCommandContext, message: string, level: "info" | "warning" | "error" = "info"): void {
	if (ctx.hasUI && ctx.ui) {
		ctx.ui.notify(message, level);
		return;
	}
	if (level === "error") {
		console.error(message);
	} else {
		console.log(message);
	}
}

export function formatReviewStatusSummary(data: SessionReviewData, redacted: SessionRedactResult): string {
	if (data.isEmpty) {
		return "Session Review: 当前会话暂无对话或工具调用条目 (0 turns)。";
	}
	const namePart = data.meta.sessionName ? ` (${data.meta.sessionName})` : "";
	const rulePart = redacted.matchedRules.length > 0 ? ` [${redacted.matchedRules.join(", ")}]` : "";
	return (
		`Session Review${namePart}: ${data.stats.turns} turns, ${data.stats.totalItems} items ` +
		`(user ${data.stats.userItems}, assistant ${data.stats.assistantItems}, ` +
		`tool ${data.stats.toolCalls} calls/${data.stats.toolResults} results), ` +
		`redactable secrets: ${redacted.totalReplacements}${rulePart}`
	);
}

/**
 * Project-local extension entry for session review (#1).
 * Provides core branch parsing, credential redaction, /review-status diagnostics,
 * Markdown export (#3), and local keyword search (#4).
 */
export default function sessionReviewExtension(pi: ExtensionAPI): void {
	pi.registerCommand("review-status", {
		description: "Inspect parsed session branch stats and credential scan summary",
		handler: async (_args, ctx) => {
			const data = parseSessionBranch(ctx.sessionManager);
			const redacted = redactSessionReviewData(data);
			notifyUser(ctx, formatReviewStatusSummary(data, redacted), "info");
		},
	});

	pi.registerCommand("export-md", {
		description: "Export active session branch to Markdown ([path] [--no-tools] [--redact])",
		getArgumentCompletions: (prefix) => getExportMdCompletions(prefix),
		handler: async (args, ctx) => {
			const parsed = parseExportMdArgs(args);
			if (!parsed.ok) {
				notifyUser(ctx, parsed.error, "warning");
				return;
			}
			const data = parseSessionBranch(ctx.sessionManager);
			if (data.isEmpty) {
				notifyUser(ctx, "/export-md: 当前会话暂无可导出消息 (0 items)。", "warning");
				return;
			}
			try {
				const result = exportSessionMarkdown(data, ctx.cwd, parsed.options);
				notifyUser(ctx, formatExportSummary(result), "info");
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				notifyUser(ctx, `/export-md: 导出失败: ${message}`, "error");
			}
		},
	});

	pi.registerCommand("find", {
		description: "Search session messages by keyword ([--user|--assistant|--tool] <keyword>)",
		getArgumentCompletions: getFindArgumentCompletions,
		handler: async (args, ctx) => {
			executeFindCommand(args, ctx, notifyUser);
		},
	});
}
