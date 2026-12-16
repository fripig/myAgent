import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanRecap, cleanSessionName, createRecapReader, nodeRecapFs, RECAP_CHUNK_BYTES, RECAP_SCAN_BYTES, type RecapFs } from "../src/recap.ts";

const SID = "cb209ec7-2fc2-473d-ae29-86b1014ab0f0";
const SUFFIX = " (turn off recaps in /config)";

function recapLine(content: string, timestamp = "2026-12-05T12:44:50.980Z"): string {
  return JSON.stringify({ type: "system", subtype: "away_summary", content, timestamp, sessionId: SID }) + "\n";
}
function otherLine(i: number): string {
  return JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: `reply ${i}` }] } }) + "\n";
}

/** A home directory with one Claude Code session file for pid 68637 and its transcript. */
async function home(transcript: string, sessionId: string = SID): Promise<{ home: string; transcript: string }> {
  const h = await mkdtemp(join(tmpdir(), "recap-"));
  await mkdir(join(h, ".claude", "sessions"), { recursive: true });
  await mkdir(join(h, ".claude", "projects", "-Users-x-git-other"), { recursive: true });
  const dir = join(h, ".claude", "projects", "-Users-x-git-pts-2026-election");
  await mkdir(dir, { recursive: true });
  await writeFile(join(h, ".claude", "sessions", "68637.json"), JSON.stringify({ pid: 68637, sessionId, cwd: "/Users/x/git/pts/2026-election" }));
  const path = join(dir, `${SID}.jsonl`);
  await writeFile(path, transcript);
  return { home: h, transcript: path };
}

// ---------- Scenario: Recap found ----------

test("Claude Code recap in snapshots: recap found through the session file", async () => {
  const { home: h } = await home(
    otherLine(1) + recapLine("舊的摘要" + SUFFIX, "2026-12-04T00:00:00.000Z") + otherLine(2) + recapLine("目標是清理 Spectra change。下一步請你決定要不要推 tag。" + SUFFIX) + otherLine(3),
  );
  const got = await createRecapReader(h).read(68637);
  assert.deepEqual(got, { recap: "目標是清理 Spectra change。下一步請你決定要不要推 tag。", recapAt: 1796474690980 });
});

test("hasSession tells whether Claude Code's session file for the pid exists", async () => {
  const { home: h } = await home(recapLine("x"));
  const reader = createRecapReader(h);
  assert.equal(await reader.hasSession(68637), true);
  assert.equal(await reader.hasSession(1234), false);
  assert.equal(await reader.hasSession(-1), false);
});

// ---------- Example: recap text cleanup ----------

test("Example: recap text cleanup", () => {
  const rows: [string, string | undefined][] = [
    ["下一步請你決定。" + SUFFIX, "下一步請你決定。"],
    ["下一步請你決定。", "下一步請你決定。"],
    ["  第一行\n第二行\u0007  ", "第一行第二行"],
    ["字".repeat(450), "字".repeat(399) + "…"],
    [SUFFIX, undefined],
  ];
  for (const [content, recap] of rows) assert.equal(cleanRecap(content), recap, JSON.stringify(content));
});

test("cleanup: exactly 400 characters is kept whole, and the suffix is removed only once", () => {
  assert.equal(cleanRecap("字".repeat(400)), "字".repeat(400));
  assert.equal(cleanRecap("a" + SUFFIX + SUFFIX), "a" + SUFFIX);
});

// ---------- Scenario: No recap is not an error ----------

test("No recap is not an error: missing session file, no transcript, no recap line", async () => {
  const { home: h } = await home(otherLine(1) + otherLine(2));
  const reader = createRecapReader(h);
  assert.equal(await reader.read(68637), undefined, "no away_summary line");
  assert.equal(await reader.read(1234), undefined, "no session file");
  const { home: h2 } = await home(recapLine("x"), "0b1d2c3e-0000-4000-8000-000000000000");
  assert.equal(await createRecapReader(h2).read(68637), undefined, "no transcript for that session");
});

test("No recap is not an error: unparsable session file, bad timestamp, non-string content, bad pid", async () => {
  const { home: h } = await home(
    recapLine("ok", "not a date") + JSON.stringify({ type: "system", subtype: "away_summary", content: 42, timestamp: "2026-12-05T12:44:50.980Z" }) + "\n",
  );
  assert.equal(await createRecapReader(h).read(68637), undefined, "no usable recap line");
  await writeFile(join(h, ".claude", "sessions", "68637.json"), "{not json");
  assert.equal(await createRecapReader(h).read(68637), undefined, "unparsable session file");
  for (const pid of [0, -1, 1.5, Number.NaN]) assert.equal(await createRecapReader(h).read(pid), undefined, String(pid));
});

test("a broken line is skipped and the earlier recap is found", async () => {
  const { home: h } = await home(recapLine("earlier") + '{"type":"system","subtype":"away_summary","content":"cut\n' + otherLine(1));
  assert.equal((await createRecapReader(h).read(68637))?.recap, "earlier");
});

// ---------- Scenario: Unsafe session id is refused ----------

test("Unsafe session id is refused: no file outside the projects directory is opened", async () => {
  const { home: h } = await home(recapLine("x"), "../../etc/passwd");
  const opened: string[] = [];
  const fs: RecapFs = {
    readFile: (p) => (opened.push(p), nodeRecapFs.readFile(p)),
    readdir: (p) => (opened.push(p), nodeRecapFs.readdir(p)),
    stat: (p) => (opened.push(p), nodeRecapFs.stat(p)),
    readRange: (p, s, l) => (opened.push(p), nodeRecapFs.readRange(p, s, l)),
  };
  assert.equal(await createRecapReader(h, fs).read(68637), undefined);
  assert.deepEqual(opened, [join(h, ".claude", "sessions", "68637.json")]);
});

test("upper-case or short session ids are refused", async () => {
  for (const sid of [SID.toUpperCase(), SID.slice(1), `${SID}x`]) {
    const { home: h } = await home(recapLine("x"), sid);
    assert.equal(await createRecapReader(h).read(68637), undefined, sid);
  }
});

// ---------- Transcript tail read with a stat cache ----------

test("a recap more than 4 MiB before the end is absent", async () => {
  const filler = "x".repeat(1023) + "\n"; // 1 KiB lines
  const { home: h, transcript } = await home(recapLine("too far"));
  await appendFile(transcript, filler.repeat(RECAP_SCAN_BYTES / 1024));
  assert.equal(await createRecapReader(h).read(68637), undefined);
});

test("a recap just inside the 4 MiB window is found", async () => {
  const filler = "x".repeat(1023) + "\n";
  const { home: h, transcript } = await home(recapLine("near"));
  await appendFile(transcript, filler.repeat(RECAP_SCAN_BYTES / 1024 - 1));
  assert.equal((await createRecapReader(h).read(68637))?.recap, "near");
});

test("a recap line split across a 256 KiB chunk boundary is found", async () => {
  const line = recapLine("跨越區塊邊界的摘要");
  const { home: h, transcript } = await home("");
  // Put the chunk boundary (RECAP_CHUNK_BYTES from the end) in the middle of the recap line.
  const tail = "y".repeat(RECAP_CHUNK_BYTES - 21) + "\n";
  await writeFile(transcript, otherLine(0) + line + tail);
  assert.equal((await createRecapReader(h).read(68637))?.recap, "跨越區塊邊界的摘要");
});

test("a second call on an unchanged transcript performs no read; a changed one is read again", async () => {
  const { home: h, transcript } = await home(recapLine("first"));
  let ranges = 0;
  const fs: RecapFs = { ...nodeRecapFs, readRange: (p, s, l) => (ranges++, nodeRecapFs.readRange(p, s, l)) };
  const reader = createRecapReader(h, fs);
  assert.equal((await reader.read(68637))?.recap, "first");
  const after = ranges;
  assert.ok(after > 0);
  assert.equal((await reader.read(68637))?.recap, "first");
  assert.equal(ranges, after, "unchanged transcript is not read");
  await appendFile(transcript, recapLine("second", "2026-12-06T00:00:00.000Z"));
  assert.deepEqual(await reader.read(68637), { recap: "second", recapAt: Date.UTC(2026, 11, 6) });
  assert.ok(ranges > after);
});

/** A reader whose fs counts the bytes read by `readRange`. */
function countingReader(h: string) {
  const counter = { bytes: 0 };
  const fs: RecapFs = {
    ...nodeRecapFs,
    readRange: async (p, s, l) => {
      const b = await nodeRecapFs.readRange(p, s, l);
      counter.bytes += b.length;
      return b;
    },
  };
  return { reader: createRecapReader(h, fs), counter };
}

test("a grown transcript is read only from where the last scan stopped, and the earlier recap is kept", async () => {
  const filler = "x".repeat(1023) + "\n";
  const { home: h, transcript } = await home(recapLine("kept") + filler.repeat(1024)); // recap 1 MiB back
  const { reader, counter } = countingReader(h);
  assert.equal((await reader.read(68637))?.recap, "kept");
  counter.bytes = 0;
  const appended = otherLine(1) + otherLine(2);
  await appendFile(transcript, appended);
  assert.equal((await reader.read(68637))?.recap, "kept");
  assert.equal(counter.bytes, Buffer.byteLength(appended), "only the appended bytes are read");
});

test("a grown transcript without any recap is not re-read from the start of the window", async () => {
  const filler = "x".repeat(1023) + "\n";
  const { home: h, transcript } = await home(filler.repeat(2048)); // 2 MiB, no recap
  const { reader, counter } = countingReader(h);
  assert.equal(await reader.read(68637), undefined);
  counter.bytes = 0;
  await appendFile(transcript, otherLine(1));
  assert.equal(await reader.read(68637), undefined);
  assert.equal(counter.bytes, Buffer.byteLength(otherLine(1)));
});

test("a recap line that was still being written is found once it is complete", async () => {
  const line = recapLine("寫到一半的摘要");
  const cut = 30;
  const { home: h, transcript } = await home(recapLine("older", "2026-12-01T00:00:00.000Z") + line.slice(0, cut));
  const reader = createRecapReader(h);
  assert.equal((await reader.read(68637))?.recap, "older");
  await appendFile(transcript, line.slice(cut));
  assert.equal((await reader.read(68637))?.recap, "寫到一半的摘要");
});

test("more than 4 MiB appended since the last scan drops the older recap", async () => {
  const filler = "x".repeat(1023) + "\n";
  const { home: h, transcript } = await home(recapLine("old"));
  const reader = createRecapReader(h);
  assert.equal((await reader.read(68637))?.recap, "old");
  await appendFile(transcript, filler.repeat(RECAP_SCAN_BYTES / 1024));
  assert.equal(await reader.read(68637), undefined);
});

test("a transcript that shrank or was rewritten is scanned again from its end", async () => {
  const { home: h, transcript } = await home(recapLine("first") + otherLine(1) + otherLine(2));
  const reader = createRecapReader(h);
  assert.equal((await reader.read(68637))?.recap, "first");
  await writeFile(transcript, recapLine("rewritten"));
  assert.equal((await reader.read(68637))?.recap, "rewritten");
});

// ---------- Claude account folder per launcher ----------

/** A home with an empty `.claude` and a second account folder `.claude-work` holding pid 512's session. */
async function twoAccounts(): Promise<{ home: string; work: string }> {
  const h = await mkdtemp(join(tmpdir(), "recap-acct-"));
  await mkdir(join(h, ".claude", "sessions"), { recursive: true });
  // A decoy transcript with the same session id under the default folder: it must not be read for this session.
  await mkdir(join(h, ".claude", "projects", "-Users-x-git-a"), { recursive: true });
  await writeFile(join(h, ".claude", "projects", "-Users-x-git-a", `${SID}.jsonl`), recapLine("預設帳號的摘要"));
  const work = join(h, ".claude-work");
  await mkdir(join(work, "sessions"), { recursive: true });
  await mkdir(join(work, "projects", "-Users-x-git-a"), { recursive: true });
  await writeFile(join(work, "sessions", "512.json"), JSON.stringify({ pid: 512, sessionId: SID }));
  await writeFile(join(work, "projects", "-Users-x-git-a", `${SID}.jsonl`), recapLine("公司帳號的摘要"));
  return { home: h, work };
}

test("Recap from the other folder: the folder holding the session file is searched, not the default one", async () => {
  const { home: h, work } = await twoAccounts();
  assert.equal((await createRecapReader(h, nodeRecapFs, [work]).read(512))?.recap, "公司帳號的摘要");
  assert.equal(await createRecapReader(h).read(512), undefined, "without the extra folder nothing is found");
});

test("a pid with a session file in ~/.claude uses ~/.claude first", async () => {
  const { home: h, work } = await twoAccounts();
  await writeFile(join(h, ".claude", "sessions", "512.json"), JSON.stringify({ pid: 512, sessionId: SID }));
  assert.equal((await createRecapReader(h, nodeRecapFs, [work]).read(512))?.recap, "預設帳號的摘要");
});

test("hasSession counts a session file in any configured folder", async () => {
  const { home: h, work } = await twoAccounts();
  assert.equal(await createRecapReader(h, nodeRecapFs, [work]).hasSession(512), true);
  assert.equal(await createRecapReader(h).hasSession(512), false);
});

// ---------- Claude Code session name in snapshots ----------

/** Rewrite pid 68637's session file with these extra fields. */
async function nameSession(h: string, extra: Record<string, unknown>, sessionId: string = SID): Promise<void> {
  await writeFile(join(h, ".claude", "sessions", "68637.json"), JSON.stringify({ pid: 68637, sessionId, ...extra }));
}

test("Example: session name cleanup", async () => {
  const rows: [unknown, unknown, string | undefined][] = [
    ["user", "daily-issue-report-history", "daily-issue-report-history"],
    ["auto", "  Orca 工作流軟體替代可能 ", "Orca 工作流軟體替代可能"],
    ["user", "a\u0007b", "ab"],
    ["user", "x".repeat(250), "x".repeat(199) + "…"],
    ["user", "   ", undefined],
    ["derived", "projects-7f", undefined],
    [undefined, "x", undefined],
    ["user", 42, undefined],
  ];
  for (const [nameSource, name, want] of rows) {
    const { home: h } = await home(otherLine(1));
    await nameSession(h, { ...(nameSource === undefined ? {} : { nameSource }), name });
    assert.equal((await createRecapReader(h).readAll(68637)).sessionName, want, JSON.stringify([nameSource, name]));
  }
});

test("cleanSessionName: exactly 200 characters is kept whole", () => {
  assert.equal(cleanSessionName("字".repeat(200)), "字".repeat(200));
  assert.equal(cleanSessionName("字".repeat(201)), "字".repeat(199) + "…");
});

test("Name set by the owner is read even when the session has no transcript yet", async () => {
  const { home: h } = await home(otherLine(1), "0b1d2c3e-0000-4000-8000-000000000000");
  await nameSession(h, { name: "daily-issue-report-history", nameSource: "user" }, "0b1d2c3e-0000-4000-8000-000000000000");
  assert.deepEqual(await createRecapReader(h).readAll(68637), { sessionName: "daily-issue-report-history" });
});

test("Rename reaches the reader while the transcript is unchanged", async () => {
  const { home: h } = await home(recapLine("R"));
  const reader = createRecapReader(h);
  await nameSession(h, { name: "A", nameSource: "user" });
  assert.equal((await reader.readAll(68637)).sessionName, "A");
  await nameSession(h, { name: "B", nameSource: "user" });
  const after = await reader.readAll(68637);
  assert.equal(after.sessionName, "B");
  assert.equal(after.recap?.recap, "R", "the cached recap is still returned");
});

test("Session file of another account gives its session name", async () => {
  const { home: h, work } = await twoAccounts();
  await writeFile(join(work, "sessions", "512.json"), JSON.stringify({ pid: 512, sessionId: SID, name: "安全性套件升版清單", nameSource: "auto" }));
  assert.equal((await createRecapReader(h, nodeRecapFs, [work]).readAll(512)).sessionName, "安全性套件升版清單");
});

test("A failing transcript lookup still gives the session name", async () => {
  const h = await mkdtemp(join(tmpdir(), "recap-noprojects-"));
  await mkdir(join(h, ".claude", "sessions"), { recursive: true });
  await writeFile(join(h, ".claude", "sessions", "68637.json"), JSON.stringify({ pid: 68637, sessionId: SID, name: "N", nameSource: "user" }));
  assert.deepEqual(await createRecapReader(h).readAll(68637), { sessionName: "N" }, "no projects folder at all");
});
