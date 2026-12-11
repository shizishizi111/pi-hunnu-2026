import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI, ExtensionCommandContext, SessionEntry, SessionHeader } from "@earendil-works/pi-coding-agent";
import sessionReviewExtension, {
	buildContextSnippet,
	formatFindResult,
	getFindArgumentCompletions,
	parseFindArgs,
	parseSessionBranch,
	searchSessionReview,
	type SessionBranchReader,
} from "../index.ts";

function createStubReader(entries: SessionEntry[], overrides: Partial<SessionHeader> = {}): SessionBranchReader {
	const header: SessionHeader = {
		type: "session",
		version: 3,
		id: overrides.id ?? "sess-find-test-001",
		timestamp: overrides.timestamp ?? "2026-12-11T08:00:00.000Z",
		cwd: overrides.cwd ?? "C:\\Users\\lenovo\\pi-lab3\\pi-hunnu-2026",
	};
	return {
		getBranch: () => entries,
		getHeader: () => header,
		getSessionId: () => header.id,
		getSessionName: () => "find-unit-demo",
		getCwd: () => header.cwd,
		getSessionFile: () => undefined,
	};
}

function buildSampleEntries(): SessionEntry[] {
	return [
		{
			type: "message",
			id: "u1",
			parentId: null,
			timestamp: "2026-12-11T08:00:01Z",
			message: {
				role: "user",
				content: "请调用 read 工具读取 packages/coding-agent/src/core/slash-commands.ts，并列出导出命令。",
			},
		},
		{
			type: "message",
			id: "a1",
			parentId: "u1",
			timestamp: "2026-12-11T08:00:02Z",
			message: {
				role: "assistant",
				content: [
					{ type: "thinking", thinking: "hidden thinking with slash-commands secret" },
					{ type: "text", text: "好的，我先读取 slash-commands 模块源码以核对 builtin slash commands。" },
					{
						type: "toolCall",
						id: "tc1",
						name: "read",
						arguments: { path: "packages/coding-agent/src/core/slash-commands.ts", offset: 1, limit: 120 },
					},
				],
			},
		},
		{
			type: "message",
			id: "tr1",
			parentId: "a1",
			timestamp: "2026-12-11T08:00:03Z",
			message: {
				role: "toolResult",
				toolCallId: "tc1",
				toolName: "read",
				isError: false,
				content: [
					{
						type: "text",
						text: "export const BUILTIN_SLASH_COMMANDS = [\n  { name: 'export', description: 'Export session to HTML or JSONL' },\n  { name: 'session', description: 'Show session stats' }\n]; // from slash-commands.ts",
					},
				],
			},
		},
		{
			type: "message",
			id: "u2",
			parentId: "tr1",
			timestamp: "2026-12-11T08:00:04Z",
			message: {
				role: "user",
				content: "请再确认一次 'export to html' 行为，并检查不存在的路径。",
			},
		},
		{
			type: "message",
			id: "tr2",
			parentId: "u2",
			timestamp: "2026-12-11T08:00:05Z",
			message: {
				role: "toolResult",
				toolCallId: "tc2",
				toolName: "read",
				isError: true,
				content: [{ type: "text", text: "ENOENT: no such file packages/missing/slash-commands.ts" }],
			},
		},
		{
			type: "message",
			id: "a2",
			parentId: "tr2",
			timestamp: "2026-12-11T08:00:06Z",
			message: {
				role: "assistant",
				content: "原版 /export 默认执行 export to html，不会生成 Markdown。",
			},
		},
	] as unknown as SessionEntry[];
}

test("parseFindArgs handles flags, quoted phrases with spaces, and edge cases", () => {
	const basic = parseFindArgs("slash-commands");
	assert.equal(basic.ok, true);
	if (basic.ok) {
		assert.equal(basic.query.keyword, "slash-commands");
		assert.deepEqual(basic.query.roles, []);
	}

	const toolFilter = parseFindArgs("--tool slash-commands.ts");
	assert.equal(toolFilter.ok, true);
	if (toolFilter.ok) {
		assert.equal(toolFilter.query.keyword, "slash-commands.ts");
		assert.deepEqual(toolFilter.query.roles, ["tool"]);
	}

	const doubleQuoted = parseFindArgs('--assistant "export to html"');
	assert.equal(doubleQuoted.ok, true);
	if (doubleQuoted.ok) {
		assert.equal(doubleQuoted.query.keyword, "export to html");
		assert.deepEqual(doubleQuoted.query.roles, ["assistant"]);
	}

	const singleQuotedTrailingFlag = parseFindArgs("'builtin slash commands' --user");
	assert.equal(singleQuotedTrailingFlag.ok, true);
	if (singleQuotedTrailingFlag.ok) {
		assert.equal(singleQuotedTrailingFlag.query.keyword, "builtin slash commands");
		assert.deepEqual(singleQuotedTrailingFlag.query.roles, ["user"]);
	}

	const endOfOptions = parseFindArgs("-- --tool");
	assert.equal(endOfOptions.ok, true);
	if (endOfOptions.ok) {
		assert.equal(endOfOptions.query.keyword, "--tool");
		assert.deepEqual(endOfOptions.query.roles, []);
	}

	// Edge cases: missing keyword, flag only, empty quotes, unclosed quote, unknown flag
	assert.equal(parseFindArgs("").ok, false);
	assert.equal(parseFindArgs("   ").ok, false);
	assert.equal(parseFindArgs("--tool").ok, false);
	assert.equal(parseFindArgs('""').ok, false);
	assert.equal(parseFindArgs('"unclosed keyword').ok, false);
	assert.equal(parseFindArgs("--unknown keyword").ok, false);
});

test("searchSessionReview supports case-insensitive search, role filters, and tool-name fallback", () => {
	const data = parseSessionBranch(createStubReader(buildSampleEntries()));

	// Case-insensitive across all roles (thinking block must stay excluded by parser)
	const allHits = searchSessionReview(data, {
		keyword: "SLASH-COMMANDS",
		roles: [],
		rawArgs: "SLASH-COMMANDS",
	});
	assert.equal(allHits.totalMatches, 5);
	assert.equal(allHits.displayedMatches.some((m) => m.snippet.includes("hidden thinking")), false);

	// Role filter: --tool slash-commands.ts
	const toolHits = searchSessionReview(data, {
		keyword: "slash-commands.ts",
		roles: ["tool"],
		rawArgs: "--tool slash-commands.ts",
	});
	assert.equal(toolHits.totalMatches, 3);
	assert.equal(toolHits.displayedMatches.every((m) => m.item.role === "tool"), true);
	const formattedTool = formatFindResult(toolHits);
	assert.equal(formattedTool.includes("共命中 3 条记录"), true);
	assert.equal(formattedTool.includes("Turn 1 | tool:read(call)"), true);
	assert.equal(formattedTool.includes("Turn 1 | tool:read(result)"), true);
	assert.equal(formattedTool.includes("Turn 2 | tool:read(result) [error]"), true);
	assert.equal(formattedTool.includes("【slash-commands.ts】"), true);

	// Role filter: --assistant with quoted phrase containing spaces
	const assistantHits = searchSessionReview(data, {
		keyword: "export to html",
		roles: ["assistant"],
		rawArgs: '--assistant "export to html"',
	});
	assert.equal(assistantHits.totalMatches, 1);
	assert.equal(assistantHits.displayedMatches[0].item.turn, 2);
	assert.equal(assistantHits.displayedMatches[0].item.role, "assistant");

	// Role filter: --user
	const userHits = searchSessionReview(data, {
		keyword: "export to html",
		roles: ["user"],
		rawArgs: '--user "export to html"',
	});
	assert.equal(userHits.totalMatches, 1);
	assert.equal(userHits.displayedMatches[0].item.turn, 2);
	assert.equal(userHits.displayedMatches[0].item.role, "user");

	// Tool name fallback search (e.g. searching for "read" matches tool calls/results even if args omit "read")
	const toolNameHits = searchSessionReview(data, {
		keyword: "read",
		roles: ["tool"],
		rawArgs: "--tool read",
	});
	assert.equal(toolNameHits.totalMatches, 3);
	assert.equal(toolNameHits.displayedMatches.every((m) => m.matchedToolNameOnly), true);
});

test("buildContextSnippet and truncation notice handle long texts and large match sets", () => {
	const longText = `${"A".repeat(80)} target-token ${"B".repeat(80)}`;
	const idx = longText.indexOf("target-token");
	const snippet = buildContextSnippet(longText, idx, "target-token".length, 15);
	assert.equal(snippet.startsWith("..."), true);
	assert.equal(snippet.endsWith("..."), true);
	assert.equal(snippet.includes("【target-token】"), true);

	const manyEntries = Array.from({ length: 15 }, (_, i) => ({
		type: "message",
		id: `u-${i + 1}`,
		parentId: i === 0 ? null : `u-${i}`,
		timestamp: `2026-12-11T08:00:${String(i).padStart(2, "0")}Z`,
		message: { role: "user", content: `Round ${i + 1}: checking slash-commands keyword` },
	})) as unknown as SessionEntry[];

	const parsed = parseSessionBranch(createStubReader(manyEntries));
	const res = searchSessionReview(
		parsed,
		{ keyword: "slash-commands", roles: [], rawArgs: "slash-commands" },
		{ maxDisplay: 5 },
	);
	assert.equal(res.totalMatches, 15);
	assert.equal(res.displayedMatches.length, 5);
	assert.equal(res.truncatedCount, 10);
	const output = formatFindResult(res);
	assert.equal(output.includes("展示前 5 条"), true);
	assert.equal(output.includes("其余 10 条命中已省略"), true);
});

test("find command handler covers normal, no-match, missing-arg, empty-session, and headless contexts", async () => {
	const registered = new Map<string, Parameters<ExtensionAPI["registerCommand"]>[1]>();
	const mockPi = {
		registerCommand: (name: string, options: Parameters<ExtensionAPI["registerCommand"]>[1]) => {
			registered.set(name, options);
		},
	} as unknown as ExtensionAPI;
	sessionReviewExtension(mockPi);

	const findCmd = registered.get("find")!;
	assert.ok(findCmd);
	assert.equal(getFindArgumentCompletions("--t")?.[0].label, "--tool");
	assert.equal(getFindArgumentCompletions("keyword"), null);

	const notifications: Array<{ message: string; type?: string }> = [];
	const populatedCtx = {
		hasUI: true,
		ui: { notify: (message: string, type?: string) => notifications.push({ message, type }) },
		sessionManager: createStubReader(buildSampleEntries()),
	} as unknown as ExtensionCommandContext;

	// 1. Normal match
	await findCmd.handler("slash-commands", populatedCtx);
	assert.equal(notifications[0].type, "info");
	assert.equal(notifications[0].message.includes("共命中 5 条记录"), true);

	// 2. Role-filtered match
	await findCmd.handler("--tool slash-commands.ts", populatedCtx);
	assert.equal(notifications[1].type, "info");
	assert.equal(notifications[1].message.includes("共命中 3 条记录"), true);

	// 3. No match boundary
	await findCmd.handler("__no_such_keyword_xyz__", populatedCtx);
	assert.equal(notifications[2].type, "info");
	assert.equal(notifications[2].message.includes("0 条命中"), true);

	// 4. Missing keyword boundary
	await findCmd.handler("", populatedCtx);
	assert.equal(notifications[3].type, "warning");
	assert.equal(notifications[3].message.includes("Usage: /find"), true);

	// 5. Empty session boundary
	const emptyCtx = {
		hasUI: true,
		ui: { notify: (message: string, type?: string) => notifications.push({ message, type }) },
		sessionManager: createStubReader([]),
	} as unknown as ExtensionCommandContext;
	await findCmd.handler("test", emptyCtx);
	assert.equal(notifications[4].type, "warning");
	assert.equal(notifications[4].message.includes("当前会话暂无可检索消息"), true);

	// 6. Headless context (hasUI=false) does not crash
	const headlessCtx = {
		hasUI: false,
		ui: undefined,
		sessionManager: createStubReader(buildSampleEntries()),
	} as unknown as ExtensionCommandContext;
	const origLog = console.log;
	const logged: string[] = [];
	console.log = (msg?: unknown) => logged.push(String(msg ?? ""));
	try {
		await findCmd.handler("--user slash-commands", headlessCtx);
	} finally {
		console.log = origLog;
	}
	assert.equal(logged.length, 1);
	assert.equal(logged[0].includes("共命中 1 条记录"), true);
});
