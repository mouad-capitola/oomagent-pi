import assert from "node:assert/strict";
import { test, mock } from "node:test";
import { readFile, mkdtemp, writeFile, rm, mkdir, symlink } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { directoryLinkType, fileSymlinkSkip } from "./helpers/symlinks.mjs";

// Resolve the host-supplied peer from Pi's dependency tree.
const require = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
const tuiUrl = pathToFileURL(require.resolve("@earendil-works/pi-tui")).href;
const { visibleWidth } = await import(tuiUrl);

const source = (await readFile(new URL("../.pi/extensions/oomagent-ui.ts", import.meta.url), "utf8"))
  .replace(/^import .*pi-coding-agent.*;$/m, 'class CustomEditor {}')
  .replace('"../lib/codemode-frame.ts"', JSON.stringify(new URL("../.pi/lib/codemode-frame.ts", import.meta.url).href))
  .replace('"../lib/footer-limits.ts"', JSON.stringify(new URL("../.pi/lib/footer-limits.ts", import.meta.url).href))
  .replace('"../lib/footer-metrics.ts"', JSON.stringify(new URL("../.pi/lib/footer-metrics.ts", import.meta.url).href))
  .replace('"../lib/project-presentation.mjs"', JSON.stringify(new URL("../.pi/lib/project-presentation.mjs", import.meta.url).href))
  .replace('"@earendil-works/pi-tui"', JSON.stringify(tuiUrl))
  .replaceAll("import.meta.url", JSON.stringify(new URL("../.pi/extensions/oomagent-ui.ts", import.meta.url).href));
const load = text => import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(text)).toString("base64")}`);
const { parseFooterGitStatus, readFooterGitStatus, messageBorder, sceneLines, readProjectTree, renderProjectPanel, renderFooterTicker, layoutFooterGroups, footerPalette, footerUsageColor, formatResponseDuration } = await load(source);
const { default: register } = await load(source);

await test("footer preserves tokens and available tools; toggles and disposes", async () => {
  const handlers = new Map();
  const commands = new Map();
  const ownDir = fileURLToPath(new URL("../.pi/extensions/", import.meta.url));
  const ownSource = { path: join(ownDir, "web-search.ts") };
  let tools = [
    ...["read", "bash", "edit", "write", "codemode"].map(name => ({ name, exposure: "direct", sourceInfo: { path: `builtin:${name}` } })),
    { name: "search", exposure: "deferred", sourceInfo: ownSource },
    { name: "document", exposure: "codemode", sourceInfo: { path: ".pi/extensions/document-reader.ts" } },
    { name: "disabled", exposure: "direct", sourceInfo: ownSource },
    { name: "hidden", exposure: "hidden", sourceInfo: ownSource },
  ];
  let activeTools = ["read", "bash", "edit", "write", "codemode", "hidden"];
  register({
    getThinkingLevel: () => "medium",
    on: (name, fn) => handlers.set(name, fn),
    registerCommand: (name, cmd) => commands.set(name, cmd),
    registerMarkdownTransformer() {},
    getAllTools: () => tools,
    getActiveTools: () => activeTools,
  });
  let factory;
  let entries = [];
  const backgrounds = [];
  const ctx = {
    mode: "tui", hasUI: true,
    cwd: dirname(dirname(ownDir.replace(/\/$/, ""))),
    sessionManager: { getBranch: () => entries, getEntries: () => entries },
    ui: {
      theme: {
        fg: (_color, text) => text,
        style: text => text,
        bg: (color, text) => { backgrounds.push(color); return text; },
      },
      setFooter: value => { factory = value; }, setTheme: () => ({ success: true }),
      setTitle() {}, setEditorComponent() {}, setHeader() {}, setWidget() {},
    },
  };
  handlers.get("session_start")({}, ctx);
  let redraws = 0;
  const makeFooter = () => factory({ requestRender: () => redraws++ }, ctx.ui.theme, {
    getGitBranch() { assert.fail("footer must not read Git"); },
    getExtensionStatuses() { assert.fail("footer must not read unrelated statuses"); },
    onBranchChange() { assert.fail("footer must not subscribe to Git"); },
  });
  const footer = makeFooter();
  try {
    assert.match(footer.render(120)[0], /◉ TOKENS 0.*🔧 TOOLS 7.*⚡ OWN 2/);
    const wide = footer.render(200);
    assert.equal(wide.length, 2, "wide terminals use exactly two HUD rows");
    assert.match(wide[0], /◉ TOKENS.*🔧 TOOLS.*⚡ OWN.*IDLE.*⎇.*◈ THINKING/);
    assert.match(wide[1], /◆.*◈ OOMAGENT-MOUAD/);
    assert.doesNotMatch(footer.render(120)[0], /Kosten|\$/);
    assert.match(footer.render(120).join("\n"), /◈ OOMAGENT-MOUAD/);
    entries = [
      { type: "message", message: { role: "user", content: "test" } },
      { type: "message", message: { role: "assistant", content: [{ type: "text", text: "antwoord" }], usage: { input: 1000, output: 8, cacheRead: 200, cacheWrite: 34 } } },
    ];
    assert.match(footer.render(120)[0], /◉ TOKENS 1\.242.*🔧 TOOLS 7.*⚡ OWN 2/);
    entries.push({ type: "message", message: { role: "user", content: "next" } });
    assert.match(footer.render(120)[0], /◉ TOKENS 1\.242/);
    tools = [...tools, { name: "new-tool", exposure: "deferred", sourceInfo: ownSource }];
    assert.match(footer.render(80)[0], /🔧 TOOLS 8.*⚡ OWN 3/);
    tools = [...tools, { name: "external-tool", exposure: "deferred", sourceInfo: { path: join(ownDir.replace(/\/$/, "") + "-other", "external.ts") } }];
    assert.match(footer.render(80)[0], /🔧 TOOLS 9.*⚡ OWN 3/);
    activeTools = activeTools.filter(name => name !== "bash");
    assert.match(footer.render(80)[0], /🔧 TOOLS 8.*⚡ OWN 3/);
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.ok(redraws > 0, "periodic refresh works without header animation");
    assert.doesNotMatch(footer.render(120)[0], /Kosten|\$/);
    tools = [];
    assert.match(footer.render(80)[0], /🔧 TOOLS 0.*⚡ OWN 0/);
    ctx.ui.theme = { fg: (_color, text) => `\x1b[32m${text}\x1b[0m`, style: text => `\x1b[36m${text}\x1b[0m`, bg: (_color, text) => text };
    for (const width of [0, 1, 10, 40, 80, 120]) {
      const lines = footer.render(width);
      assert.ok(lines.length >= 2);
      assert.ok(lines.every(line => visibleWidth(line) === width));
    }
    assert.ok(backgrounds.every(color => color === "userMessageBg"));
  } finally {
    footer.dispose();
    footer.dispose();
  }
  const beforeDispose = redraws;
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal(redraws, beforeDispose, "disposed footer stops refreshing");
  await commands.get("oom-footer").handler("", ctx);
  assert.equal(factory, undefined);
  await commands.get("oom-footer").handler("", ctx);
  assert.equal(typeof factory, "function");
  makeFooter().dispose();
  handlers.get("session_shutdown")();
});

await test("footer identity bounces in both directions and stays within terminal width", () => {
  const theme = { style: text => text };
  const badge = "◈ OOMAGENT-MOUAD";
  for (const width of [0, 1, 10, 16, 28, 80]) {
    const distance = Math.max(0, width - visibleWidth(badge));
    for (let frame = 0; frame < 4 * distance + 4; frame++) {
      const line = renderFooterTicker(width, frame, theme);
      assert.equal(visibleWidth(line), width);
      if (width >= visibleWidth(badge)) {
        const phase = distance ? frame % (2 * distance) : 0;
        assert.equal(line.indexOf(badge), phase <= distance ? phase : 2 * distance - phase);
      }
    }
  }
});

await test("reload resets displayed usage without erasing history; toggles and tree keep new usage", async () => {
  const handlers = new Map();
  const commands = new Map();
  let factory;
  const entry = (id, input) => ({
    type: "message", id,
    message: { role: "assistant", usage: { input, output: 10, cacheRead: 20, cacheWrite: 30 } },
  });
  let entries = [
    entry("old", 900),
    { type: "message", id: "missing-old", message: { role: "assistant" } },
  ];
  const ctx = {
    mode: "tui", hasUI: true, cwd: "/project",
    sessionManager: { getBranch: () => [], getEntries: () => entries.map(e => ({ ...e })) },
    ui: {
      theme: { fg: (_color, text) => text, style: text => text, bg: (_color, text) => text },
      setFooter: value => { factory = value; }, setTheme: () => ({ success: true }),
      setTitle() {}, setEditorComponent() {}, setHeader() {}, setWidget() {},
    },
  };
  register({
    getThinkingLevel: () => "medium",
    on: (name, fn) => handlers.set(name, fn),
    registerCommand: (name, cmd) => commands.set(name, cmd), registerMarkdownTransformer() {},
    getActiveTools: () => [], getAllTools: () => [],
  });
  let footer;
  const install = () => { footer = factory({ requestRender() {} }); };
  const expectUsage = tokens => {
    const line = footer.render(120)[0];
    assert.ok(line.includes(`◉ TOKENS ${tokens}`), line);
    assert.doesNotMatch(line, /Kosten|\$/);
  };
  try {
    handlers.get("session_start")({ reason: "startup" }, ctx);
    install();
    expectUsage("0");
    assert.equal(entries.length, 2, "history is not erased");
    entries.push(entry("new", 1000));
    expectUsage("1.060");
    handlers.get("session_tree")?.({}, ctx);
    expectUsage("1.060");
    await commands.get("oom-footer").handler("", ctx);
    assert.equal(factory, undefined);
    await commands.get("oom-footer").handler("", ctx);
    install();
    expectUsage("1.060");

    handlers.get("session_start")({ reason: "reload" }, ctx);
    install();
    expectUsage("0");
    assert.equal(entries.length, 3);
    entries.push(entry("after-reload", 2000));
    expectUsage("2.060");
    entries.push({ type: "usage", id: "warming", usage: {
      input: 100, output: 0, cacheRead: 20, cacheWrite: 0,
    } });
    expectUsage("2.180");
    entries.push({ type: "message", id: "missing-new", message: { role: "assistant" } });
    expectUsage("2.180*");
    handlers.get("session_start")({ reason: "reload" }, ctx);
    install();
    expectUsage("0");

    entries = [];
    handlers.get("session_start")({ reason: "new" }, ctx);
    install();
    expectUsage("0");
    entries.push(entry("first", 0));
    expectUsage("60");
  } finally {
    footer?.dispose();
    handlers.get("session_shutdown")();
  }
});

await test("footer tracks complete response duration, Git refresh, toggles and unavailable Git", async () => {
  const root = await mkdtemp(join(tmpdir(), "oomagent-footer-live-"));
  const handlers = new Map();
  const commands = new Map();
  let factory;
  let now = 100;
  const clock = mock.method(performance, "now", () => now);
  register({
    getThinkingLevel: () => "medium",
    on: (name, fn) => handlers.set(name, fn),
    registerCommand: (name, cmd) => commands.set(name, cmd),
    registerMarkdownTransformer() {},
    getAllTools: () => [], getActiveTools: () => [],
  });
  const ctx = {
    mode: "tui", hasUI: true, cwd: root,
    sessionManager: { getEntries: () => [] },
    ui: {
      theme: { fg: (_color, text) => text, bg: (_color, text) => text, style: text => text },
      setFooter: value => { factory = value; }, setTheme: () => ({ success: true }),
      setTitle() {}, setEditorComponent() {}, setHeader() {}, setWidget() {},
    },
  };
  let footer;
  const install = () => { footer = factory({ requestRender() {} }); };
  const details = () => footer.render(140).join("\n");
  const waitFor = async pattern => {
    for (let i = 0; i < 100 && !pattern.test(details()); i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.match(details(), pattern);
  };
  try {
    await promisify(execFile)("git", ["init", "-b", "main"], {
      cwd: root,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
    });
    handlers.get("session_start")({}, ctx);
    install();
    assert.match(details(), /◇ —.*⎇ laden/);
    await waitFor(/⎇ main · 0 niet gestaged · 0 klaar voor commit · ↑[?] te pushen/);
    handlers.get("before_agent_start")();
    now = 1350;
    assert.match(details(), /[◐◓◑◒] 0m 01s/);
    handlers.get("agent_end")?.({});
    handlers.get("before_agent_start")();
    now = 2600;
    assert.match(details(), /[◐◓◑◒] 0m 02s/);
    await commands.get("oom-motion").handler("", {
      ...ctx, ui: { ...ctx.ui, notify() {} },
    });
    await commands.get("oom-footer").handler("", ctx);
    await commands.get("oom-footer").handler("", ctx);
    install();
    assert.match(details(), /[◐◓◑◒] 0m 02s/);
    await writeFile(join(root, "new.txt"), "");
    // Wait for the initial read before requesting the post-response refresh.
    await waitFor(/⎇ main/);
    handlers.get("agent_settled")();
    await waitFor(/⎇ main · 1 niet gestaged · 0 klaar voor commit · ↑[?] te pushen/);
    now = 10100;
    assert.match(details(), /✓ 0m 02s/);
    handlers.get("agent_settled")();
    assert.match(details(), /✓ 0m 02s/);
    handlers.get("before_agent_start")();
    assert.match(details(), /[◐◓◑◒] 0m 00s/);
    now = 70100;
    assert.match(details(), /[◐◓◑◒] 1m 00s/);
    now = 131099;
    assert.match(details(), /[◐◓◑◒] 2m 00s/);
    handlers.get("session_start")({}, ctx);
    install();
    assert.match(details(), /◇ —/);
    for (const width of [0, 1, 20, 40, 80, 140]) {
      assert.ok(footer.render(width).every(line => visibleWidth(line) === width));
    }
    ctx.cwd = join(root, "missing");
    await commands.get("oom-footer").handler("", ctx);
    await commands.get("oom-footer").handler("", ctx);
    install();
    await waitFor(/⎇ niet beschikbaar/);
    footer.dispose();
    footer.dispose();
  } finally {
    handlers.get("session_shutdown")();
    clock.mock.restore();
    await rm(root, { recursive: true, force: true });
  }
});

await test("Git parser counts files once, handles renames/newlines and conflicts", () => {
  const output = "# branch.head feature/test\0# branch.ab +2 -3\0" +
    "1 MM N... 100644 100644 100644 abc abc both.txt\0" +
    "2 R. N... 100644 100644 100644 abc abc R100 new\nname.txt\0old\nname.txt\0" +
    "? untracked\nfile.txt\0u UU N... 100644 100644 100644 100644 abc abc abc conflict.txt\0";
  assert.deepEqual(parseFooterGitStatus(output), {
    branch: "feature/test", changed: 4, unstaged: 2, staged: 2, untracked: 1, conflicts: 1, ahead: 2, behind: 3,
  });
  assert.equal(parseFooterGitStatus("# branch.head main\0").ahead, null);
  assert.equal(parseFooterGitStatus("# branch.head (detached)\0").branch, "(detached)");
  assert.throws(() => parseFooterGitStatus(""));
  assert.throws(() => parseFooterGitStatus("# branch.head main\0# branch.ab invalid\0"));
  assert.throws(() => parseFooterGitStatus("# branch.head main\0unexpected\0"));
  assert.throws(() => parseFooterGitStatus("# branch.head main\0" + "2 R. incomplete\0"));
});

await test("Git cancellation handles failed spawns without signalling the parent process group", async () => {
  const root = await mkdtemp(join(tmpdir(), "oomagent-footer-cancel-"));
  try {
    const moduleUrl = `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source)).toString("base64")}`;
    const script = join(root, "check.mjs");
    await writeFile(script, `
      import assert from "node:assert/strict";
      import { ChildProcess } from "node:child_process";
      import { getEventListeners } from "node:events";
      const { readFooterGitStatus } = await import(${JSON.stringify(moduleUrl)});
      // Fail safely if the regression returns: never send a signal with no PID.
      const originalKill = ChildProcess.prototype.kill;
      let killed = 0;
      ChildProcess.prototype.kill = function (...args) {
        assert.ok(this.pid > 0, "Must not kill an unspawned child");
        killed++;
        return originalKill.apply(this, args);
      };
      const root = ${JSON.stringify(root)};
      const missing = ${JSON.stringify(join(root, "missing"))};
      async function cancel(cwd) {
        const controller = new AbortController();
        const pending = readFooterGitStatus(cwd, controller.signal);
        controller.abort();
        await assert.rejects(pending, { name: "AbortError" });
        assert.equal(getEventListeners(controller.signal, "abort").length, 0);
      }
      await assert.rejects(readFooterGitStatus(root, AbortSignal.abort()), { name: "AbortError" });
      await cancel(missing);
      assert.equal(killed, 0, "failed cwd must not be signalled");
      const controller = new AbortController();
      await assert.rejects(readFooterGitStatus(missing, controller.signal), { code: "ENOENT" });
      assert.equal(getEventListeners(controller.signal, "abort").length, 0);
      await cancel(root);
      assert.equal(killed, 1, "a running Git child must still be cancelled");
      for (const key of Object.keys(process.env)) if (key.toUpperCase() === "PATH") delete process.env[key];
      process.env.PATH = root; // Missing Git, not just missing cwd.
      await cancel(root);
      assert.equal(killed, 1, "missing executable must not be signalled");
      await assert.rejects(readFooterGitStatus(root), { code: "ENOENT" });
      console.log("cancellation-safe");
    `);
    // A separate POSIX process group contains any future native kill regression.
    const { stdout } = await promisify(execFile)(process.execPath, [script], {
      cwd: root, detached: process.platform !== "win32", timeout: 10000,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_TEST_CONTEXT" && !key.startsWith("GIT_"))),
    });
    assert.match(stdout, /cancellation-safe/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

await test("Git stats read local changes and upstream counts without fetching", async () => {
  const root = await mkdtemp(join(tmpdir(), "oomagent-footer-git-"));
  const exec = promisify(execFile);
  const git = async (...args) => (await exec("git", args, {
    cwd: root,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  })).stdout.trim();
  try {
    await git("init", "-b", "main");
    await git("config", "user.name", "Footer Test");
    await git("config", "user.email", "footer@example.invalid");
    await git("config", "commit.gpgsign", "false");
    await git("config", "core.hooksPath", join(root, "no-hooks"));
    await writeFile(join(root, "tracked.txt"), "base\n");
    await git("add", ".");
    await git("commit", "-m", "base");
    const base = await git("rev-parse", "HEAD");
    assert.equal((await readFooterGitStatus(root)).changed, 0);
    assert.equal((await readFooterGitStatus(root)).ahead, null);
    await git("config", "remote.origin.url", root);
    await git("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
    await git("update-ref", "refs/remotes/origin/main", base);
    await git("branch", "--set-upstream-to=origin/main", "main");
    await writeFile(join(root, "tracked.txt"), "next\n");
    await git("add", ".");
    await git("commit", "-m", "ahead");
    await writeFile(join(root, "tracked.txt"), "staged\n");
    await git("add", ".");
    await writeFile(join(root, "tracked.txt"), "also unstaged\n");
    // Windows rejects newlines in filenames; the parser fixture above still covers them.
    await writeFile(join(root, process.platform === "win32" ? "new-file.txt" : "new\nfile.txt"), "new\n");
    assert.deepEqual(await readFooterGitStatus(root), {
      branch: "main", changed: 2, unstaged: 2, staged: 1, untracked: 1, conflicts: 0, ahead: 1, behind: 0,
    });
    await git("checkout", "--detach");
    const detached = await readFooterGitStatus(root);
    assert.equal(detached.branch, "(detached)");
    assert.equal(detached.ahead, null);
  } finally { await rm(root, { recursive: true, force: true }); }
  await assert.rejects(readFooterGitStatus(root));
});

await test("quiet startup hides the custom header on startup, new and reload, with explicit opt-in", async () => {
  const handlers = new Map(), commands = new Map();
  let headerFactory, editorFactory, footerFactory;
  const ctx = { mode: "tui", hasUI: true, cwd: fileURLToPath(new URL("../", import.meta.url)), ui: {
    theme: { fg: (_color, text) => text, bg: (_color, text) => text, bold: text => text },
    setFooter: factory => { footerFactory = factory; },
    setEditorComponent: factory => { editorFactory = factory; },
    setHeader: factory => { headerFactory = factory; },
    setTitle() {}, setWidget() {}, setTheme: () => ({ success: true }),
  } };
  register({
    getSettings: () => ({ quietStartup: true }),
    on: (name, handler) => handlers.set(name, handler),
    registerCommand: (name, command) => commands.set(name, command),
    registerMarkdownTransformer() {},
  });
  try {
    for (const reason of ["startup", "new", "reload"]) {
      handlers.get("session_start")({ reason }, ctx);
      const header = headerFactory({ requestRender() {} });
      assert.equal(typeof footerFactory, "function");
      assert.equal(typeof editorFactory, "function");
      for (const width of [0, 1, 30, 80, 120]) assert.deepEqual(header.render(width), []);
      await commands.get("oom-screen").handler("", ctx);
      assert.match(header.render(120).join("\n"), /ORBITAL NETWORK/);
      handlers.get("session_shutdown")();
    }
  } finally { handlers.get("session_shutdown")(); }
});

await test("orbital header and message dividers fit narrow terminals and follow theme changes", () => {
  const handlers = new Map();
  const commands = new Map();
  let headerFactory;
  let transform;
  let selectedTheme;
  let editorFactory;
  const ctx = {
    mode: "tui", hasUI: true, cwd: fileURLToPath(new URL("../", import.meta.url)),
    ui: {
      theme: { fg: (_color, text) => text, bg: (_color, text) => text, bold: text => text },
      setFooter() {}, setTitle() {}, setEditorComponent: factory => { editorFactory = factory; },
      setHeader: factory => { headerFactory = factory; },
      setWidget: (_key, widget) => assert.equal(widget, undefined),
      setTheme: name => { selectedTheme = name; return { success: true }; },
    },
  };
  register({
    getThinkingLevel: () => "medium",
    on: (name, handler) => handlers.set(name, handler),
    registerCommand: (name, command) => commands.set(name, command),
    registerMarkdownTransformer: fn => { transform = fn; },
  });
  handlers.get("session_start")({}, ctx);
  const header = headerFactory({ requestRender() {} });
  void commands.get("oom-tree").handler("", ctx); // Test the orbital panel without the separate tree.
  try {
    assert.equal(selectedTheme, "oomagent-swiss");
    assert.equal(header.render(100).length, 4, "compact orbital panel is shown by default");
    assert.match(header.render(100)[0], /OomAgent.*ENGINEERING WORKSPACE/);
    assert.match(header.render(100)[1], /Inspecteren.*Bouwen.*Verifiëren/);
    assert.match(header.render(100)[2], /\/help.*\/model.*\/settings.*\/oom-tree/);
    assert.match(header.render(40)[0], /OomAgent/);
    assert.equal(header.render(40).length, 2);
    ctx.ui.theme = {
      fg: (color, text) => `\x1b[${color === "borderMuted" ? 31 : color === "borderAccent" ? 32 : 36}m${text}\x1b[0m`,
      bg: (_color, text) => text, bold: text => `\x1b[1m${text}\x1b[22m`,
    };
    for (const width of [0, 1, 10, 40, 47, 48, 80, 120]) {
      const lines = header.render(width);
      assert.equal(lines.length, width < 48 ? 2 : 4);
      assert.ok(lines.every(line => visibleWidth(line) === width));
      if (width > 0) assert.ok(lines.every(line => line.includes("\x1b[36m")), "uses the current theme");
    }
    const markdown = "**Hello**\n\n```python\nprint('hello')\n```";
    const output = transform(markdown, { messageType: "user", availableWidth: 80, isStreaming: false });
    assert.match(output, /\x1b\[1m\x1b\[31m┏ Mouad /);
    assert.match(output, /┗━+┛/);
    assert.ok(output.includes(markdown), "Markdown content stays intact");
    const editor = editorFactory({}, {}, {});
    assert.equal(editor.brandBorder("───"), "\x1b[36m───\x1b[0m");
    const streaming = transform(markdown, { messageType: "assistant", availableWidth: 80, isStreaming: true });
    assert.match(streaming, /\x1b\[1m\x1b\[32m┏ pi-Oomagent /);
    assert.ok(!streaming.includes("┗"), "no closing divider while streaming");
    for (const width of [40, 110, 160, 240]) {
      for (const messageType of ["user", "assistant"]) {
        const content = "Long text ".repeat(80);
        const framed = transform(content, { messageType, availableWidth: width, isStreaming: false });
        assert.equal(visibleWidth(framed.split("\n")[0]), width, "border matches the Markdown render width, including wide terminals");
        assert.equal(visibleWidth(framed.split("\n").at(-1)), width);
        assert.ok(framed.includes(content), "do not alter Markdown or truncate message content");
      }
    }
    const completed = transform(markdown, { messageType: "assistant", availableWidth: 80, isStreaming: false });
    assert.match(completed, /\x1b\[1m\x1b\[32m┗━+┛/);
    assert.ok(completed.includes(markdown));
    assert.equal(transform(markdown, { messageType: "assistant-thinking", availableWidth: 80, isStreaming: false }), markdown);
    assert.equal(transform("", { messageType: "user", availableWidth: 80, isStreaming: false }), "");
    commands.get("oom-screen").handler("", ctx);
    assert.match(header.render(100)[0], /ORBITAL NETWORK/);
    for (const width of [48, 64, 80, 120]) {
      assert.ok(header.render(width).every(line => visibleWidth(line) <= width));
    }
    handlers.get("before_agent_start")();
    assert.equal(header.render(100).length, 4);
  } finally {
    header.dispose();
    handlers.get("session_shutdown")();
  }
});

await test("orbital node scene and heavy dividers stay within terminal columns", () => {
  for (const frame of [0, 1, 20]) {
    const scene = sceneLines(frame);
    assert.equal(scene.length, 11);
    assert.ok(scene.every(line => visibleWidth(line.map(cell => cell.text).join("")) === 64));
    assert.ok(scene.flat().some(cell => cell.text === "◎"));
  }
  for (const width of [0, 1, 3, 4, 10, 40, 80]) {
    for (const bottom of [false, true]) {
      const border = messageBorder("日本語 OomAgent", width, bottom);
      assert.ok(visibleWidth(border) <= width);
      if (width >= 4) {
        assert.equal(visibleWidth(border), width);
        assert.ok(border.startsWith(bottom ? "┗" : "┏"));
        assert.ok(border.endsWith(bottom ? "┛" : "┓"));
        assert.ok(!border.includes("┄"));
      }
    }
  }
});

await test("project tree reads names only, bounds depth and hides sensitive/noisy entries", async () => {
  const root = await mkdtemp(join(tmpdir(), "oomagent-tree-"));
  try {
    await mkdir(join(root, "src", "deep"), { recursive: true });
    await writeFile(join(root, "src", "deep", "never-shown.txt"), "");
    await writeFile(join(root, "src", "app.ts"), "");
    await writeFile(join(root, "src", "extra.ts"), "");
    await writeFile(join(root, "README.md"), "not read by the tree");
    for (const name of [".git", ".serena", "node_modules"]) {
      await mkdir(join(root, name));
      await writeFile(join(root, name, "hidden.txt"), "");
    }
    for (const name of [".env", ".env.local", process.platform === "win32" ? "bad\u202e[31m.txt" : "bad\x1b[31m.txt", "日本語.txt"]) {
      await writeFile(join(root, name), "");
    }
    await symlink(join(root, "src"), join(root, "linked"), directoryLinkType);
    const entries = await readProjectTree(root);
    const text = entries.map(entry => entry.text).join("\n");
    assert.match(text, /📁 src/);
    assert.match(text, /📄 README.md/);
    assert.match(text, /日本語/);
    assert.match(text, /bad\?\[31m/);
    assert.match(text, /1 meer/);
    assert.doesNotMatch(text, /hidden|never-shown|\.env|node_modules|\.git|\.serena|linked|\x1b/);
    assert.equal(entries[0].directory, true, "directories appear first");
    for (let i = 0; i < 30; i++) await writeFile(join(root, `file-${i}.txt`), "");
    assert.ok((await readProjectTree(root)).length <= 65);
    await assert.rejects(readProjectTree(join(root, "missing")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

await test("project tree omits file symlinks", { skip: fileSymlinkSkip }, async () => {
  const root = await mkdtemp(join(tmpdir(), "oomagent-tree-links-"));
  try {
    await writeFile(join(root, "README.md"), "not read");
    await symlink(join(root, "README.md"), join(root, "linked-file"));
    assert.doesNotMatch((await readProjectTree(root)).map(entry => entry.text).join("\n"), /linked-file/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

await test("project panel fits emoji, ANSI, resize, empty, loading and error states", () => {
  const theme = {
    fg: (_color, text) => `\x1b[36m${text}\x1b[0m`,
    bg: (_color, text) => text,
  };
  const entries = Array.from({ length: 20 }, (_, i) => ({
    text: `├─ 📁 日本語-${i}`, directory: true,
  }));
  for (const width of [0, 1, 10, 40, 80, 109, 110, 120, 200]) {
    for (const items of [undefined, [], entries]) {
      const lines = renderProjectPanel(["OomAgent"], items, "/project/日本語", width, theme);
      assert.ok(lines.every(line => visibleWidth(line) === width));
      assert.ok(lines.length <= 12);
      if (width >= 110) assert.match(lines[0], /OomAgent.*│.*📁/);
    }
  }
  assert.match(renderProjectPanel([], undefined, "/project", 80, theme).join("\n"), /laden/);
  assert.match(renderProjectPanel([], undefined, "/project", 80, theme, true).join("\n"), /Niet leesbaar/);
  assert.match(renderProjectPanel([], [], "/project", 80, theme).join("\n"), /Lege map/);
});

await test("header loads a real project panel and toggles it without changing the footer", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const handlers = new Map();
  const commands = new Map();
  let factory;
  let footer;
  let redraws = 0;
  register({
    getThinkingLevel: () => "medium",
    on: (name, fn) => handlers.set(name, fn),
    registerCommand: (name, command) => commands.set(name, command),
    registerMarkdownTransformer() {},
  });
  const ctx = {
    mode: "tui", hasUI: true, cwd: root,
    ui: {
      theme: { fg: (_color, text) => text, bg: (_color, text) => text, bold: text => text },
      setFooter: value => { footer = value; }, setTitle() {}, setEditorComponent() {},
      setHeader: value => { factory = value; }, setWidget() {},
      setTheme: () => ({ success: true }),
    },
  };
  let header;
  try {
    handlers.get("session_start")({}, ctx);
    const initialFooter = footer;
    header = factory({ requestRender: () => redraws++ });
    assert.match(header.render(120).join("\n"), /Structuur laden/);
    for (let i = 0; i < 50 && !header.render(120).join("\n").includes("📁 .pi"); i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.match(header.render(120).join("\n"), /📁 \.pi/);
    await commands.get("oom-tree").handler("", ctx);
    assert.equal(header.render(120).length, 4);
    assert.doesNotMatch(header.render(120).join("\n"), /📁 \.pi/);
    await commands.get("oom-tree").handler("", ctx);
    assert.match(header.render(120).join("\n"), /📁 \.pi/);
    assert.equal(footer, initialFooter);
    assert.ok(redraws > 0);
    header.dispose();
    header.dispose();
    const stopped = redraws;
    await new Promise(resolve => setTimeout(resolve, 220));
    assert.equal(redraws, stopped);
  } finally {
    header?.dispose();
    handlers.get("session_shutdown")();
  }
});

await test("theme validates with Pi's loader", async () => {
  const hostRoot = dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));
  const { loadThemeFromPath } = await import(pathToFileURL(join(hostRoot, "modes/interactive/theme/theme.js")).href);
  const theme = loadThemeFromPath(fileURLToPath(new URL("../.pi/themes/oomagent-swiss.json", import.meta.url)));
  assert.equal(theme.name, "oomagent-swiss");
  assert.equal(theme.appearance, "dark");
  const palette = JSON.parse(await readFile(new URL("../.pi/themes/oomagent-swiss.json", import.meta.url), "utf8"));
  // Preserve the selected dark palette, including distinct pending/success/error panels.
  // These literals are intentional expectations, not values inferred from the theme under test.
  const expectedRolesByColor = {
    "#569cd6": ["accent","customMessageLabel","mdHeading","mdQuoteBorder","mdListBullet","syntaxKeyword","thinkingLow"],
    "#454545": ["border","mdCodeBlockBorder","mdHr"],
    "#007acc": ["borderAccent"],
    "#333333": ["borderMuted"],
    "#89d185": ["success","toolDiffAdded"],
    "#f48771": ["error","toolDiffRemoved"],
    "#cca700": ["warning"],
    "#9d9d9d": ["muted","thinkingText","mdQuote","thinkingMinimal"],
    "#858585": ["dim","toolDiffContext","thinkingOff"],
    "#d4d4d4": ["text","userMessageText","customMessageText","toolOutput","mdCodeBlock","syntaxOperator","syntaxPunctuation"],
    "#264f78": ["selectedBg"],
    "#252526": ["scrollbarTrack","userMessageBg","customMessageBg","toolPendingBg"],
    "#797979": ["scrollbarThumb"],
    "#613214": ["searchMatchBg"],
    "#ffffff": ["searchMatchText"],
    "#1e1e1e": ["toolSuccessBg"],
    "#332222": ["toolErrorBg"],
    "#dcdcaa": ["toolTitle","syntaxFunction","thinkingXhigh","bashMode"],
    "#3794ff": ["mdLink"],
    "#9cdcfe": ["mdLinkUrl","syntaxVariable"],
    "#ce9178": ["mdCode","syntaxString","thinkingMax"],
    "#6a9955": ["syntaxComment"],
    "#b5cea8": ["syntaxNumber"],
    "#4ec9b0": ["syntaxType","thinkingMedium"],
    "#c586c0": ["thinkingHigh"],
  };
  const expectedColors = Object.fromEntries(Object.entries(expectedRolesByColor)
    .flatMap(([color, roles]) => roles.map(role => [role, color])));
  assert.deepEqual(palette.colors, expectedColors);
  assert.equal(palette.vars.white, "#ffffff");
  assert.deepEqual(palette.export, { pageBg: "#1e1e1e", cardBg: "#252526", infoBg: "#2d2d30" });
  for (const role of Object.keys(expectedColors)) {
    const background = role.endsWith("Bg");
    const ansi = background ? theme.getBgAnsi(role) : theme.getFgAnsi(role);
    assert.match(ansi, /\x1b\[[0-9;]+m/, role + " resolves to a terminal color");
    assert.notEqual(ansi, background ? "\x1b[49m" : "\x1b[39m", role + " is not the terminal default");
  }
  for (const role of ["customMessageBg", "toolPendingBg"]) {
    assert.equal(theme.bg(role, "output"), theme.bg("userMessageBg", "output"));
  }
  assert.notEqual(theme.bg("toolSuccessBg", "output"), theme.bg("toolPendingBg", "output"));
  assert.notEqual(theme.bg("toolErrorBg", "output"), theme.bg("toolSuccessBg", "output"));
  assert.ok(theme.fg("accent", "OomAgent").includes("OomAgent"));
  const ticker = renderFooterTicker(28, 1, theme);
  assert.equal(visibleWidth(ticker), 28);
  assert.ok(ticker.includes("\x1b["), "footer rendering uses terminal color/style escapes");
});

await test("footer shows live model and thinking level, including changes while motion is paused", async () => {
  const handlers = new Map();
  const commands = new Map();
  let factory;
  let model = { provider: "openai-codex", id: "gpt-6.1-sol" };
  let thinking = "medium";
  let redraws = 0;
  register({
    on: (name, fn) => handlers.set(name, fn),
    registerCommand: (name, command) => commands.set(name, command),
    registerMarkdownTransformer() {},
    getAllTools: () => [], getActiveTools: () => [],
    getThinkingLevel: () => thinking,
  });
  const ctx = {
    mode: "tui", hasUI: true, cwd: "/project",
    get model() { return model; },
    getContextUsage: () => ({ percent: 23, contextWindow: model?.provider === "anthropic" ? 200000 : 272000 }),
    sessionManager: { getEntries: () => [] },
    ui: {
      theme: { fg: (_color, text) => text, bg: (_color, text) => text, style: text => text },
      setFooter: value => { factory = value; }, setTheme: () => ({ success: true }),
      setTitle() {}, setEditorComponent() {}, setHeader() {}, setWidget() {}, notify() {},
    },
  };
  handlers.get("session_start")({}, ctx);
  const footer = factory({ requestRender() { redraws++; } });
  try {
    assert.match(footer.render(100).join(" "), /◈ THINKING medium.*◆ openai-codex\/gpt-6\.1-sol/);
    assert.match(footer.render(200)[1], /gpt-6\.1-sol.*ChatGPT week \?%.*CTX 23\.0% \/ 272k/);
    await commands.get("oom-motion").handler("", ctx);
    const beforeModelChange = redraws;
    model = { provider: "anthropic", id: "another-model" };
    handlers.get("model_select")({ model }, ctx);
    assert.equal(redraws, beforeModelChange + 1, "model changes request an immediate redraw");
    assert.match(footer.render(100).join(" "), /◆ anthropic\/another-model/);
    assert.doesNotMatch(footer.render(100).join(" "), /gpt-6|ChatGPT/);
    assert.match(footer.render(100).join(" "), /CTX 23\.0% \/ 200k/);
    for (const level of ["off", "minimal", "low", "medium", "high", "xhigh", "max"]) {
      thinking = level;
      const beforeLevelChange = redraws;
      handlers.get("thinking_level_select")({ level }, ctx);
      assert.equal(redraws, beforeLevelChange + 1);
      assert.ok(footer.render(100).join(" ").includes("◈ THINKING " + level));
    }
    model = undefined;
    assert.match(footer.render(100).join(" "), /◆ niet beschikbaar/);
    model = { provider: "custom", id: "日本語".repeat(60) };
    ctx.ui.theme = {
      fg: (_color, text) => `\x1b[36m${text}\x1b[0m`,
      bg: (_color, text) => text, style: text => text,
    };
    for (const width of [0, 1, 10, 40, 80, 120, 500]) {
      const lines = footer.render(width);
      assert.ok(lines.length >= 2);
      assert.ok(lines.every(line => visibleWidth(line) === width));
    }
    // Real control characters in custom model metadata cannot inject terminal escapes.
    model = { provider: "custom", id: "bad" + String.fromCharCode(27) + "[31m" + String.fromCharCode(10) };
    assert.match(footer.render(100).join(" "), /bad\?\[31m\?/);
    assert.doesNotMatch(footer.render(100).join(" "), /\x1b\[31m|\n/);
  } finally {
    footer.dispose();
    handlers.get("session_shutdown")();
  }
  const stopped = redraws;
  handlers.get("model_select")({}, ctx);
  handlers.get("thinking_level_select")({}, ctx);
  assert.equal(redraws, stopped, "disposed footer is not redrawn");
});

await test("non-terminal sessions do not install a footer", () => {
  const handlers = new Map();
  register({ on: (name, fn) => handlers.set(name, fn), registerCommand() {}, registerMarkdownTransformer() {} });
  for (const mode of ["rpc", "print", "json"]) {
    handlers.get("session_start")({}, { mode, hasUI: true, ui: { setFooter() { assert.fail("terminal-only"); } } });
  }
});

await test("HUD wraps complete telemetry without losing long Unicode values", () => {
  const theme = { fg: (_color, text) => `\x1b[36m${text}\x1b[0m`, style: text => `\x1b[36m${text}\x1b[0m` };
  const groups = ["◉ TOKENS 25.976.204*", "🔧 TOOLS 82", "⚡ OWN 13", "◆ custom/日本語-model-e\u0301".repeat(3)];
  const plain = s => s.replace(/\x1b\[[0-9;]*m/g, "").replace(/[\s│]/g, "");
  for (const width of [4, 10, 20, 40, 80, 120, 200]) {
    const lines = layoutFooterGroups(groups, width, theme);
    assert.ok(lines.every(line => visibleWidth(line) <= width));
    assert.equal(plain(lines.join("")), plain(groups.join("")), `retains values at ${width} columns`);
  }
});

await test("HUD badge animates while idle; response spinner stops; timers clean up", async () => {
  const handlers = new Map();
  const commands = new Map();
  const timers = new Set();
  const interval = mock.method(globalThis, "setInterval", (callback, delay) => {
    const timer = { callback, delay, unref() {} }; timers.add(timer); return timer;
  });
  const clear = mock.method(globalThis, "clearInterval", timer => timers.delete(timer));
  let factory;
  let now = 100;
  const clock = mock.method(performance, "now", () => now);
  const ctx = {
    mode: "tui", hasUI: true, cwd: "/nonexistent-hud-test-project",
    model: { provider: "openai-codex", id: "gpt-6-astra" },
    sessionManager: { getEntries: () => [] },
    ui: {
      theme: { fg: (_color, text) => text, bg: (_color, text) => text, style: text => text },
      setFooter: value => { factory = value; }, setTheme: () => ({ success: true }),
      setTitle() {}, setEditorComponent() {}, setHeader() {}, setWidget() {}, notify() {},
    },
  };
  register({
    on: (name, fn) => handlers.set(name, fn), registerCommand: (name, cmd) => commands.set(name, cmd),
    registerMarkdownTransformer() {}, getThinkingLevel: () => "medium", getAllTools: () => [], getActiveTools: () => [],
  });
  const animations = () => [...timers].filter(timer => timer.delay === 150);
  let footer;
  try {
    handlers.get("session_start")({}, ctx);
    footer = factory({ requestRender() {} });
    assert.equal(animations().length, 1);
    handlers.get("before_agent_start")();
    assert.equal(animations().length, 1);
    for (const frame of ["◐", "◓", "◑", "◒", "◐"]) {
      assert.ok(footer.render(120).join(" ").includes(frame));
      animations()[0].callback();
    }
    handlers.get("before_agent_start")();
    assert.equal(animations().length, 1, "continuation never duplicates timers");
    await commands.get("oom-motion").handler("", ctx);
    assert.equal(animations().length, 0);
    assert.match(footer.render(120).join(" "), /◐/);
    await commands.get("oom-motion").handler("", ctx);
    assert.equal(animations().length, 1);
    now = 42900;
    handlers.get("agent_settled")();
    assert.equal(animations().length, 1);
    assert.match(footer.render(120).join(" "), /✓ 0m 42s · READY/);
    now = 90000;
    assert.match(footer.render(120).join(" "), /✓ 0m 42s/);
    for (const reason of ["error", "aborted"]) {
      handlers.get("before_agent_start")();
      handlers.get("message_end")({ message: { role: "assistant", stopReason: reason } });
      handlers.get("agent_settled")();
      assert.equal(animations().length, 1);
      assert.match(footer.render(120).join(" "), reason === "error" ? /!.*ERROR/ : /◇.*ABORTED/);
    }
    handlers.get("before_agent_start")();
    await commands.get("oom-footer").handler("", ctx);
    assert.equal(animations().length, 0);
    await commands.get("oom-footer").handler("", ctx);
    footer = factory({ requestRender() {} });
    assert.equal(animations().length, 1);
    handlers.get("session_shutdown")();
    assert.equal(timers.size, 0);
  } finally {
    footer?.dispose(); handlers.get("session_shutdown")();
    interval.mock.restore(); clear.mock.restore(); clock.mock.restore();
  }
});


await test("footer colors distinguish metrics, light mode and usage thresholds", () => {
  for (const appearance of ["light", "dark"]) {
    const theme = { appearance };
    const colors = footerPalette(theme);
    assert.equal(new Set(Object.values(colors).map(c => JSON.stringify(c))).size, 7);
    for (const value of [undefined, NaN, Infinity, -1]) {
      assert.deepEqual(footerUsageColor(value, theme), colors.muted);
    }
    for (const value of [0, 17, 74.9]) assert.deepEqual(footerUsageColor(value, theme), colors.cyan);
    for (const value of [75, 89.9]) assert.deepEqual(footerUsageColor(value, theme), colors.amber);
    for (const value of [90, 100]) assert.deepEqual(footerUsageColor(value, theme), colors.red);
  }
  assert.notDeepEqual(footerPalette({ appearance: "light" }), footerPalette({ appearance: "dark" }));
  const calls = [];
  renderFooterTicker(40, 0, { appearance: "dark", style: (text, options) => { calls.push(options); return text; } });
  assert.deepEqual(calls[0], { fg: footerPalette({ appearance: "dark" }).purple, bold: true });
});

await test("response duration rolls seconds into minutes without premature rounding", () => {
  for (const [ms, expected] of [
    [0, "0m 00s"], [999, "0m 00s"], [1000, "0m 01s"],
    [59999, "0m 59s"], [60000, "1m 00s"], [61000, "1m 01s"],
    [119999, "1m 59s"], [120000, "2m 00s"], [3600000, "60m 00s"],
  ]) assert.equal(formatResponseDuration(ms), expected);
  for (const value of [undefined, NaN, Infinity, -1]) assert.equal(formatResponseDuration(value), "—");
});
