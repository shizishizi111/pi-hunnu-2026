import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import type { ExtensionAPI, ExtensionCommandContext, SessionEntry, SessionHeader } from "@earendil-works/pi-coding-agent";
import sessionReviewExtension, {
	extractTextContent,
	formatReviewStatusSummary,
	parseSessionBranch,
	redactSensitiveText,
	redactSessionReviewData,
	type SessionBranchReader,
} from "../index.ts";

function createStubReader(entries: SessionEntry[], overrides: Partial<SessionHeader> = {}): SessionBranchReader {
	const header: SessionHeader = {
		type: "session",
		version: 3,
		id: overrides.id ?? "sess-test-001",
		timestamp: overrides.timestamp ?? "2026-12-10T02:00:00.000Z",
		cwd: overrides.cwd ?? "D:\\CodexProject\\Pi-Agent-Lab02\\pi-hunnu-2026",
	};
	return {
		getBranch: () => entries,
		getHeader: () => header,
		getSessionId: () => header.id,
		getSessionName: () => "Review Test Session",
		getCwd: () => header.cwd,
		getSessionFile: () => undefined,
	};
}

test("parseSessionBranch skips system/thinking entries and extracts turns + tool calls/results", () => {
	const entries = [
		{ type: "model_change", id: "e0", parentId: null, timestamp: "2026-12-10T02:00:01Z", provider: "deepseek", modelId: "deepseek-flash" },
		{ type: "message", id: "e1", parentId: "e0", timestamp: "2026-12-10T02:00:02Z", message: { role: "system", content: "secret system prompt" } },
		{
			type: "message",
			id: "e2",
			parentId: "e1",
			timestamp: "2026-12-10T02:00:03Z",
			message: { role: "user", content: [{ type: "text", text: "请读取 slash-commands.ts" }] },
		},
		{
			type: "message",
			id: "e3",
			parentId: "e2",
			timestamp: "2026-12-10T02:00:04Z",
			message: {
				role: "assistant",
				content: [
					{ type: "thinking", thinking: "internal chain of thought should be omitted" },
					{ type: "text", text: "我来读取该文件。" },
					{ type: "toolCall", id: "call_1", name: "read", arguments: { path: "packages/coding-agent/src/core/slash-commands.ts" } },
				],
			},
		},
		{
			type: "message",
			id: "e4",
			parentId: "e3",
			timestamp: "2026-12-10T02:00:05Z",
			message: {
				role: "toolResult",
				toolName: "read",
				toolCallId: "call_1",
				isError: false,
				content: [{ type: "text", text: "export const BUILTIN_SLASH_COMMANDS = [];" }],
			},
		},
		{
			type: "message",
			id: "e5",
			parentId: "e4",
			timestamp: "2026-12-10T02:00:06Z",
			message: {
				role: "assistant",
				content: [{ type: "text", text: "不要泄露 API_KEY=sk-demo-1234567890abcdef" }],
			},
		},
	] as unknown as SessionEntry[];

	const parsed = parseSessionBranch(createStubReader(entries));
	assert.equal(parsed.isEmpty, false);
	assert.equal(parsed.stats.turns, 1);
	assert.equal(parsed.stats.userItems, 1);
	assert.equal(parsed.stats.assistantItems, 2);
	assert.equal(parsed.stats.toolCalls, 1);
	assert.equal(parsed.stats.toolResults, 1);
	assert.equal(parsed.stats.toolErrors, 0);
	assert.equal(parsed.items.length, 5);
	assert.equal(parsed.items.some((item) => item.text.includes("secret system prompt")), false);
	assert.equal(parsed.items.some((item) => item.text.includes("internal chain of thought")), false);
	assert.equal(parsed.items[2].role, "tool");
	assert.equal(parsed.items[2].toolKind, "call");
	assert.equal(parsed.items[3].toolKind, "result");
});

test("parseSessionBranch handles empty session safely", () => {
	const parsed = parseSessionBranch(createStubReader([]));
	assert.equal(parsed.isEmpty, true);
	assert.equal(parsed.items.length, 0);
	assert.equal(parsed.stats.turns, 0);
	assert.equal(parsed.stats.totalItems, 0);
});

test("redactSensitiveText masks common credentials without harming file paths", () => {
	const sample = [
		"读取文件 packages/coding-agent/src/core/slash-commands.ts",
		"API_KEY=sk-demo-1234567890abcdef",
		"token: ghp_demoToken1234567890abcdef",
		"Authorization: Bearer demo-bearer-token-987654",
		"PASSWORD=\"super-secret-pw\"",
	].join("\n");

	const res = redactSensitiveText(sample);
	assert.equal(res.text.includes("packages/coding-agent/src/core/slash-commands.ts"), true);
	assert.equal(res.text.includes("sk-demo-1234567890abcdef"), false);
	assert.equal(res.text.includes("ghp_demoToken1234567890abcdef"), false);
	assert.equal(res.text.includes("demo-bearer-token-987654"), false);
	assert.equal(res.text.includes("super-secret-pw"), false);
	assert.equal(res.text.includes("API_KEY=[REDACTED]"), true);
	assert.equal(res.text.includes("Bearer [REDACTED]"), true);
	assert.ok(res.replacements >= 4);

	// Idempotency: already redacted text should yield 0 new hits
	const secondPass = redactSensitiveText(res.text);
	assert.equal(secondPass.replacements, 0);
});

test("redactSessionReviewData returns deep copy and counts hits", () => {
	const data = parseSessionBranch(
		createStubReader([
			{
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: "2026-12-10T02:00:00Z",
				message: { role: "user", content: "测试密钥 sk-demo-1234567890abcdef" },
			} as unknown as SessionEntry,
		]),
	);

	const redacted = redactSessionReviewData(data);
	assert.equal(redacted.totalReplacements, 1);
	assert.equal(redacted.data.items[0].text, "测试密钥 [REDACTED]");
	assert.equal(data.items[0].text.includes("sk-demo-1234567890abcdef"), true);
	const summary = formatReviewStatusSummary(data, redacted);
	assert.equal(summary.includes("redactable secrets: 1"), true);
});

test("sessionReviewExtension registers commands and handles empty + populated contexts", async () => {
	const registered = new Map<string, Parameters<ExtensionAPI["registerCommand"]>[1]>();
	const mockPi = {
		registerCommand: (name: string, options: Parameters<ExtensionAPI["registerCommand"]>[1]) => {
			registered.set(name, options);
		},
	} as unknown as ExtensionAPI;

	sessionReviewExtension(mockPi);
	assert.deepEqual([...registered.keys()].sort(), ["export-md", "find", "review-status"]);

	const notifications: Array<{ message: string; type?: string }> = [];
	const emptyCtx = {
		hasUI: true,
		ui: { notify: (message: string, type?: string) => notifications.push({ message, type }) },
		sessionManager: createStubReader([]),
	} as unknown as ExtensionCommandContext;

	await registered.get("review-status")!.handler("", emptyCtx);
	await registered.get("find")!.handler("", emptyCtx);
	await registered.get("find")!.handler("slash-commands", emptyCtx);
	await registered.get("export-md")!.handler("./out.md", emptyCtx);

	assert.equal(notifications.length, 4);
	assert.equal(notifications[0].message.includes("0 turns"), true);
	assert.equal(notifications[1].type, "warning");
	assert.equal(notifications[2].type, "warning");
	assert.equal(notifications[3].type, "warning");
});

test("extractTextContent handles strings and blocks cleanly", () => {
	assert.equal(extractTextContent("  hello  "), "hello");
	assert.equal(extractTextContent([{ type: "thinking", thinking: "skip" }, { type: "text", text: "ok" }]), "ok");
});

test("parses real baseline session JSONL file when present", () => {
	const templatePath = "D:\\CodexProject\\Pi-Agent-Lab02\\p06-host-session-template.jsonl";
	if (!fs.existsSync(templatePath)) return;
	const lines = fs
		.readFileSync(templatePath, "utf8")
		.trim()
		.split(/\r?\n/)
		.map((l) => JSON.parse(l));
	const header = lines[0] as SessionHeader;
	const entries = lines.slice(1) as SessionEntry[];
	const parsed = parseSessionBranch({
		getBranch: () => entries,
		getHeader: () => header,
		getSessionId: () => header.id,
		getSessionName: () => undefined,
		getCwd: () => header.cwd,
		getSessionFile: () => templatePath,
	});
	assert.equal(parsed.stats.turns, 3);
	assert.equal(parsed.stats.toolCalls, 6);
	assert.equal(parsed.stats.toolResults, 6);
	assert.equal(parsed.stats.toolErrors, 1);
	const redacted = redactSessionReviewData(parsed);
	assert.ok(redacted.totalReplacements >= 2);
});
