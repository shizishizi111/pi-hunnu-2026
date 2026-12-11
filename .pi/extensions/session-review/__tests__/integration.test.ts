import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
	createAgentSession,
	DefaultResourceLoader,
	SessionManager,
} from "../../../../packages/coding-agent/dist/index.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function populateAcceptanceSession(sm: SessionManager): void {
	const t0 = Date.parse("2026-12-11T08:10:00.000Z");

	// Turn 1: user asks to read slash-commands.ts -> assistant calls read -> toolResult returns source snippet
	sm.appendMessage({
		role: "user",
		content: "请调用 read 工具读取 packages/coding-agent/src/core/slash-commands.ts，并列出与会话和导出相关的命令。",
		timestamp: t0,
	});
	sm.appendMessage({
		role: "assistant",
		content: [
			{ type: "text", text: "我将读取 slash-commands.ts 来核对内置斜杠命令列表。" },
			{
				type: "toolCall",
				id: "call_read_1",
				name: "read",
				arguments: { path: "packages/coding-agent/src/core/slash-commands.ts", offset: 1, limit: 100 },
			},
		],
		api: "openai-completions",
		provider: "deepseek",
		model: "deepseek-flash",
		usage: {
			input: 100,
			output: 40,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 140,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "toolUse",
		timestamp: t0 + 1000,
	});
	sm.appendMessage({
		role: "toolResult",
		toolCallId: "call_read_1",
		toolName: "read",
		content: [
			{
				type: "text",
				text: "// packages/coding-agent/src/core/slash-commands.ts\nexport const BUILTIN_SLASH_COMMANDS = ['export', 'session', 'tree', 'reload'];",
			},
		],
		isError: false,
		timestamp: t0 + 2000,
	});
	sm.appendMessage({
		role: "assistant",
		content: [
			{
				type: "text",
				text: "核对完毕：slash-commands.ts 定义了 /export、/session、/tree 与 /reload，但不包含 /find。",
			},
		],
		api: "openai-completions",
		provider: "deepseek",
		model: "deepseek-flash",
		usage: {
			input: 200,
			output: 50,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 250,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: t0 + 3000,
	});

	// Turn 2: user mentions quoted phrase & demo secret placeholder
	sm.appendMessage({
		role: "user",
		content: "请说明原版 /export 行为，并提醒不要泄露 API_KEY=sk-demo-1234567890abcdef。",
		timestamp: t0 + 4000,
	});
	sm.appendMessage({
		role: "assistant",
		content: [
			{
				type: "text",
				text: "原版 /export 默认执行 export to html；注意不要公开 API_KEY=sk-demo-1234567890abcdef。",
			},
		],
		api: "openai-completions",
		provider: "deepseek",
		model: "deepseek-flash",
		usage: {
			input: 120,
			output: 30,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 150,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: t0 + 5000,
	});
}

function buildCommandContext(
	sm: SessionManager,
	notifications: Array<{ message: string; type?: string }>,
): ExtensionCommandContext {
	return {
		hasUI: true,
		ui: {
			notify: (message: string, type?: string) => {
				notifications.push({ message, type });
			},
		},
		sessionManager: sm,
	} as unknown as ExtensionCommandContext;
}

test("Pi DefaultResourceLoader auto-discovers session-review extension and executes /find with zero token cost", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-session-review-int-"));
	try {
		const loader = new DefaultResourceLoader({
			cwd: REPO_ROOT,
			agentDir: tmpDir,
			noSkills: true,
			noPromptTemplates: true,
			noThemes: true,
		});
		await loader.reload({ resolveProjectTrust: async () => true });

		const extResult = loader.getExtensions();
		assert.deepEqual(extResult.errors, []);

		const reviewExt = extResult.extensions.find((ext) =>
			ext.path.replace(/\\/g, "/").endsWith(".pi/extensions/session-review/index.ts"),
		);
		assert.ok(reviewExt, "Expected .pi/extensions/session-review/index.ts to be loaded");
		assert.equal(reviewExt.commands.has("find"), true);
		assert.equal(reviewExt.commands.has("review-status"), true);
		assert.equal(reviewExt.commands.has("export-md"), true);

		const sm = SessionManager.create(REPO_ROOT, tmpDir);
		populateAcceptanceSession(sm);

		const { session } = await createAgentSession({
			cwd: REPO_ROOT,
			agentDir: tmpDir,
			sessionManager: sm,
			resourceLoader: loader,
		});

		try {
			const statsBefore = session.getSessionStats();
			const findCmd = reviewExt.commands.get("find")!;
			const notifications: Array<{ message: string; type?: string }> = [];
			const ctx = buildCommandContext(sm, notifications);

			// Acceptance 1a: /find slash-commands
			await findCmd.handler("slash-commands", ctx);
			assert.equal(notifications[0].type, "info");
			assert.equal(notifications[0].message.includes("共命中 5 条记录"), true);
			assert.equal(notifications[0].message.includes("Turn 1 | user"), true);
			assert.equal(notifications[0].message.includes("Turn 1 | assistant"), true);
			assert.equal(notifications[0].message.includes("Turn 1 | tool:read(call)"), true);
			assert.equal(notifications[0].message.includes("【slash-commands】"), true);

			// Acceptance 1b: /find --tool slash-commands.ts
			await findCmd.handler("--tool slash-commands.ts", ctx);
			assert.equal(notifications[1].type, "info");
			assert.equal(notifications[1].message.includes("共命中 2 条记录"), true);
			assert.equal(notifications[1].message.includes("Turn 1 | tool:read(call)"), true);
			assert.equal(notifications[1].message.includes("Turn 1 | tool:read(result)"), true);
			assert.equal(notifications[1].message.includes("Turn 1 | user"), false);

			// Acceptance 1c: quoted keyword with spaces
			await findCmd.handler('--assistant "export to html"', ctx);
			assert.equal(notifications[2].type, "info");
			assert.equal(notifications[2].message.includes("共命中 1 条记录"), true);
			assert.equal(notifications[2].message.includes("Turn 2 | assistant"), true);

			// Verify zero token consumption and zero extra messages sent to model
			const statsAfter = session.getSessionStats();
			assert.equal(statsAfter.totalMessages, statsBefore.totalMessages);
			assert.equal(statsAfter.tokens.total, statsBefore.tokens.total);
			assert.equal(statsAfter.cost, statsBefore.cost);
		} finally {
			session.dispose();
		}
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Boundary cases (empty session, missing arg, no match) and built-in regression (/export, /session, /tree, /reload)", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-session-review-reg-"));
	try {
		const loader = new DefaultResourceLoader({
			cwd: REPO_ROOT,
			agentDir: tmpDir,
			noSkills: true,
			noPromptTemplates: true,
			noThemes: true,
		});
		await loader.reload({ resolveProjectTrust: async () => true });

		const reviewExt = loader
			.getExtensions()
			.extensions.find((ext) => ext.path.replace(/\\/g, "/").endsWith(".pi/extensions/session-review/index.ts"));
		assert.ok(reviewExt);
		const findCmd = reviewExt.commands.get("find")!;

		// Boundary 1: Empty session
		const emptySm = SessionManager.create(REPO_ROOT, tmpDir);
		const emptyNotifs: Array<{ message: string; type?: string }> = [];
		await findCmd.handler("test", buildCommandContext(emptySm, emptyNotifs));
		assert.equal(emptyNotifs[0].type, "warning");
		assert.equal(emptyNotifs[0].message.includes("当前会话暂无可检索消息"), true);
		assert.equal(emptySm.getEntries().length, 0);

		// Populated session for missing-arg, no-match, and built-in regression
		const sm = SessionManager.create(REPO_ROOT, tmpDir);
		populateAcceptanceSession(sm);
		const { session } = await createAgentSession({
			cwd: REPO_ROOT,
			agentDir: tmpDir,
			sessionManager: sm,
			resourceLoader: loader,
		});

		try {
			const beforeCount = sm.getEntries().length;
			const notifs: Array<{ message: string; type?: string }> = [];
			const ctx = buildCommandContext(sm, notifs);

			// Boundary 2: Missing keyword
			await findCmd.handler("", ctx);
			assert.equal(notifs[0].type, "warning");
			assert.equal(notifs[0].message.includes("Usage: /find"), true);

			// Boundary 3: No match
			await findCmd.handler("__no_such_keyword_xyz__", ctx);
			assert.equal(notifs[1].type, "info");
			assert.equal(notifs[1].message.includes("0 条命中"), true);

			// Neither boundary call appends messages to the session
			assert.equal(sm.getEntries().length, beforeCount);

			// Regression 1: Built-in /export HTML and JSONL
			const htmlPath = path.join(tmpDir, "baseline.html");
			const jsonlPath = path.join(tmpDir, "baseline.jsonl");
			await session.exportToHtml(htmlPath);
			await session.exportToJsonl(jsonlPath);

			const htmlContent = fs.readFileSync(htmlPath, "utf8");
			assert.equal(htmlContent.trimStart().startsWith("<!DOCTYPE html>"), true);

			const reopened = SessionManager.open(jsonlPath, tmpDir);
			assert.ok(reopened.getBranch().length >= 6);

			// Regression 2: Built-in /session stats and /tree structure
			const stats = session.getSessionStats();
			assert.equal(stats.userMessages, 2);
			assert.equal(stats.toolCalls, 1);
			assert.equal(stats.toolResults, 1);
			assert.equal(stats.tokens.total, 540);
			assert.ok(sm.getTree().length >= 1);

			// Regression 3: Built-in /reload hot-reloads extension without error
			await session.reload();
			const reloadedExtResult = loader.getExtensions();
			assert.deepEqual(reloadedExtResult.errors, []);
			const reloadedReviewExt = reloadedExtResult.extensions.find((ext) =>
				ext.path.replace(/\\/g, "/").endsWith(".pi/extensions/session-review/index.ts"),
			);
			assert.ok(reloadedReviewExt?.commands.has("find"));

			const postReloadNotifs: Array<{ message: string; type?: string }> = [];
			await reloadedReviewExt!.commands.get("find")!.handler(
				"--tool slash-commands.ts",
				buildCommandContext(sm, postReloadNotifs),
			);
			assert.equal(postReloadNotifs[0].type, "info");
			assert.equal(postReloadNotifs[0].message.includes("共命中 2 条记录"), true);
		} finally {
			session.dispose();
		}
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
