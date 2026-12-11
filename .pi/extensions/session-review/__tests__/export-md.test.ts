import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	exportSessionMarkdown,
	parseExportMdArgs,
	renderSessionMarkdown,
	resolveExportPath,
	type ExportMdOptions,
} from "../export-md.ts";
import type { ReviewItem, SessionReviewData } from "../parser.ts";

function makeItem(overrides: Partial<ReviewItem> & Pick<ReviewItem, "index" | "turn" | "role" | "text">): ReviewItem {
	return {
		entryId: `entry-${overrides.index}`,
		timestamp: "2026-12-11T00:00:00.000Z",
		...overrides,
	};
}

function makeData(token = "普通内容"): SessionReviewData {
	const items: ReviewItem[] = [
		makeItem({ index: 1, turn: 1, role: "user", text: "请总结这次会话" }),
		makeItem({ index: 2, turn: 1, role: "assistant", text: "好的" }),
		makeItem({
			index: 3,
			turn: 1,
			role: "tool",
			toolName: "read",
			toolKind: "call",
			text: '{\n  "path": "README.md"\n}',
		}),
		makeItem({
			index: 4,
			turn: 1,
			role: "tool",
			toolName: "read",
			toolKind: "result",
			text: token,
		}),
	];
	return {
		meta: {
			sessionId: "session-test",
			sessionName: "导出测试",
			cwd: "C:\\workspace",
			createdAt: "2026-12-11T00:00:00.000Z",
			version: 4,
		},
		stats: {
			turns: 1,
			totalItems: items.length,
			userItems: 1,
			assistantItems: 1,
			toolItems: 2,
			toolCalls: 1,
			toolResults: 1,
			toolErrors: 0,
		},
		items,
		isEmpty: false,
	};
}

const DEFAULT_OPTIONS: ExportMdOptions = { includeTools: true, redact: false };

test("parseExportMdArgs defaults to current directory and includes tools", () => {
	const parsed = parseExportMdArgs("");
	assert.equal(parsed.ok, true);
	if (!parsed.ok) return;
	assert.deepEqual(parsed.options, { includeTools: true, redact: false, outputPath: undefined });
});

test("parseExportMdArgs reads flags and positional path in any order", () => {
	const parsed = parseExportMdArgs("--redact ./out/session.md --no-tools");
	assert.equal(parsed.ok, true);
	if (!parsed.ok) return;
	assert.deepEqual(parsed.options, { includeTools: false, redact: true, outputPath: "./out/session.md" });
});

test("parseExportMdArgs keeps spaces inside quoted paths", () => {
	const parsed = parseExportMdArgs('--redact "my notes/session review.md"');
	assert.equal(parsed.ok, true);
	if (!parsed.ok) return;
	assert.equal(parsed.options.outputPath, "my notes/session review.md");
});

test("parseExportMdArgs honors the -- terminator", () => {
	const parsed = parseExportMdArgs("-- --redact.md");
	assert.equal(parsed.ok, true);
	if (!parsed.ok) return;
	assert.equal(parsed.options.outputPath, "--redact.md");
	assert.equal(parsed.options.redact, false);
});

test("parseExportMdArgs rejects unknown options, extra paths, and unclosed quotes", () => {
	const unknown = parseExportMdArgs("--bogus");
	assert.equal(unknown.ok, false);
	const extra = parseExportMdArgs("a.md b.md");
	assert.equal(extra.ok, false);
	const unclosed = parseExportMdArgs('"unfinished');
	assert.equal(unclosed.ok, false);
});

test("resolveExportPath builds a timestamped default name in the session cwd", () => {
	const now = new Date(2026, 11, 11, 9, 5, 7);
	const path = resolveExportPath("C:\\workspace", undefined, now);
	assert.equal(path, join("C:\\workspace", "session-review-20261211-090507.md"));
});

test("resolveExportPath appends the default name for directory targets", () => {
	const now = new Date(2026, 0, 2, 3, 4, 5);
	const path = resolveExportPath("C:\\workspace", "exports\\", now);
	assert.equal(path, join("C:\\workspace", "exports", "session-review-20260102-030405.md"));
});

test("renderSessionMarkdown includes metadata, turns, dialogue, and tool details", () => {
	const rendered = renderSessionMarkdown(makeData(), DEFAULT_OPTIONS, new Date("2026-12-11T01:00:00.000Z"));
	assert.match(rendered.markdown, /# Session Review: 导出测试/);
	assert.match(rendered.markdown, /- Session ID: `session-test`/);
	assert.match(rendered.markdown, /## Turn 1/);
	assert.match(rendered.markdown, /### User\n\n请总结这次会话/);
	assert.match(rendered.markdown, /### Assistant\n\n好的/);
	assert.match(rendered.markdown, /<summary>Tool call: read<\/summary>/);
	assert.match(rendered.markdown, /<summary>Tool result: read<\/summary>/);
	assert.equal(rendered.items, 4);
	assert.equal(rendered.toolItems, 2);
});

test("renderSessionMarkdown omits tool blocks with --no-tools", () => {
	const rendered = renderSessionMarkdown(makeData(), { includeTools: false, redact: false });
	assert.doesNotMatch(rendered.markdown, /Tool call/);
	assert.doesNotMatch(rendered.markdown, /Tool result/);
	assert.equal(rendered.items, 2);
	assert.equal(rendered.toolItems, 0);
});

test("renderSessionMarkdown redacts credentials and reports the hit count", () => {
	const rendered = renderSessionMarkdown(makeData("token sk-test-abcdefghijklmnop"), {
		includeTools: true,
		redact: true,
	});
	assert.match(rendered.markdown, /\[REDACTED\]/);
	assert.doesNotMatch(rendered.markdown, /sk-test-abcdefghijklmnop/);
	assert.equal(rendered.redactions, 1);
	assert.deepEqual(rendered.matchedRules, ["sk-api-key"]);
});

test("renderSessionMarkdown fences tool content that contains backticks", () => {
	const rendered = renderSessionMarkdown(makeData("```js\nconsole.log(1)\n```"), DEFAULT_OPTIONS);
	assert.match(rendered.markdown, /````\n```js/);
});

test("exportSessionMarkdown creates missing directories and writes the file", () => {
	const dir = mkdtempSync(join(tmpdir(), "session-review-export-"));
	try {
		const options: ExportMdOptions = {
			includeTools: true,
			redact: true,
			outputPath: join(dir, "nested", "review.md"),
		};
		const result = exportSessionMarkdown(makeData("key sk-test-abcdefghijklmnop"), dir, options);
		assert.equal(result.path, join(dir, "nested", "review.md"));
		assert.equal(existsSync(result.path), true);
		assert.ok(result.bytes > 0);
		assert.match(readFileSync(result.path, "utf8"), /# Session Review: 导出测试/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("exportSessionMarkdown defaults to a Markdown file inside the cwd", () => {
	const dir = mkdtempSync(join(tmpdir(), "session-review-export-"));
	try {
		const result = exportSessionMarkdown(makeData(), dir, DEFAULT_OPTIONS);
		assert.equal(result.path.startsWith(dir), true);
		assert.match(result.path, /session-review-\d{8}-\d{6}\.md$/);
		assert.equal(existsSync(result.path), true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
