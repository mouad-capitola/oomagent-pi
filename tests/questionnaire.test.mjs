import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, access } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Use Pi's installed loader and schema library; simulate only user dialog responses.
// No model calls, credentials, subprocesses or external services are needed.
const hostUrl = import.meta.resolve("@earendil-works/pi-coding-agent");
const hostRoot = dirname(fileURLToPath(hostUrl));
const { loadExtensions } = await import(pathToFileURL(join(hostRoot, "core/extensions/loader.js")).href);
const { Value } = await import(pathToFileURL(createRequire(hostUrl).resolve("typebox/value")).href);
const root = fileURLToPath(new URL("../", import.meta.url));
const loaded = await loadExtensions([join(root, ".pi/extensions/questionnaire.ts")], root);
assert.deepEqual(loaded.errors, []);
const tool = loaded.extensions[0].tools.get("questionnaire").definition;
const question = {
  id: "scope", label: "Omvang", prompt: "Wat wil je?",
  options: [{ value: "small", label: "Klein" }, { value: "large", label: "Groot" }],
};

function fixture(steps, signal = new AbortController().signal, hasUI = true) {
  const pending = [...steps];
  const calls = [];
  const notices = [];
  function take(kind, title, options, opts) {
    calls.push({ kind, title, options });
    assert.equal(opts.signal, signal);
    const step = pending.shift();
    assert.ok(step, `Unexpected ${kind}`);
    assert.equal(step.kind, kind);
    if (step.run) return step.run(options);
    return typeof step.answer === "number" ? options[step.answer] : step.answer;
  }
  return {
    calls, notices,
    run: (questions = [question]) => tool.execute("test", { questions }, signal, undefined, {
      hasUI,
      ui: {
        select: async (title, choices, opts) => take("select", title, choices, opts),
        input: async (title, placeholder, opts) => take("input", title, placeholder, opts),
        notify: (...args) => notices.push(args),
      },
    }),
    done: () => assert.equal(pending.length, 0),
  };
}

test("questionnaire loads as a deferred sequential tool and validates its schema", () => {
  assert.equal(tool.exposure, "deferred");
  assert.equal(tool.executionMode, "sequential");
  assert.ok(Value.Check(tool.parameters, { questions: [question] }));
  assert.ok(!Value.Check(tool.parameters, { questions: [] }));
  assert.ok(!Value.Check(tool.parameters, { questions: [{ ...question, options: [] }] }));
  assert.ok(!Value.Check(tool.parameters, { questions: Array(9).fill(question) }));
  assert.ok(!Value.Check(tool.parameters, { questions: [{ ...question, options: Array(9).fill(question.options[0]) }] }));
});

test("selection returns the actual option and stable value", async () => {
  const f = fixture([{ kind: "select", answer: 1 }]);
  const r = await f.run();
  assert.deepEqual(r.details, {
    cancelled: false,
    answers: [{ id: "scope", value: "large", label: "Groot", wasCustom: false }],
  });
  assert.match(f.calls[0].title, /1\/1/);
  assert.match(f.calls[0].options.at(-1), /Anders/);
  assert.equal(JSON.parse(r.content[0].text).answers[0].value, "large");
  f.done();
});

test("multiple questions appear in order with descriptions and progress", async () => {
  const f = fixture([{ kind: "select", answer: 0 }, { kind: "select", answer: 1 }]);
  const r = await f.run([question, {
    ...question, id: "priority",
    options: question.options.map(o => ({ ...o, description: "Toelichting" })),
  }]);
  assert.deepEqual(r.details.answers.map(a => a.id), ["scope", "priority"]);
  assert.match(f.calls[1].title, /2\/2/);
  assert.match(f.calls[1].options[0], /Toelichting/);
  f.done();
});

test("custom answer is trimmed and marked as custom", async () => {
  const f = fixture([{ kind: "select", answer: 2 }, { kind: "input", answer: "  Mijn keuze  " }]);
  const r = await f.run();
  assert.equal(r.details.answers[0].value, "Mijn keuze");
  assert.equal(r.details.answers[0].wasCustom, true);
  assert.equal(JSON.parse(r.content[0].text).answers[0].label, undefined, "do not duplicate custom text in output");
  f.done();
});

test("Escape in custom input returns to options", async () => {
  const f = fixture([{ kind: "select", answer: 2 }, { kind: "input" }, { kind: "select", answer: 0 }]);
  assert.equal((await f.run()).details.answers[0].value, "small");
  f.done();
});

test("empty and overlong custom answers are not accepted", async () => {
  for (const answer of ["  ", "x".repeat(1001)]) {
    const f = fixture([{ kind: "select", answer: 2 }, { kind: "input", answer }, { kind: "select", answer: 0 }]);
    assert.equal((await f.run()).details.answers[0].wasCustom, false);
    assert.equal(f.notices.length, 1);
    f.done();
  }
});

test("cancellation discards partial answers and stops the turn", async () => {
  const f = fixture([{ kind: "select", answer: 0 }, { kind: "select" }]);
  const r = await f.run([question, { ...question, id: "priority" }]);
  assert.deepEqual(r.details, { cancelled: true, answers: [] });
  assert.equal(r.terminate, true);
  f.done();
});

test("allowOther false offers only defined options", async () => {
  const f = fixture([{ kind: "select", answer: 0 }]);
  await f.run([{ ...question, allowOther: false }]);
  assert.equal(f.calls[0].options.length, 2);
  f.done();
});

test("duplicate labels still select the correct value", async () => {
  const f = fixture([{ kind: "select", answer: 1 }]);
  const r = await f.run([{ ...question, options: question.options.map(o => ({ ...o, label: "Zelfde" })) }]);
  assert.equal(r.details.answers[0].value, "large");
  f.done();
});

test("invalid IDs/options rejected before displaying UI", async () => {
  const invalid = [
    [], [question, question], [{ ...question, id: " " }], [{ ...question, prompt: " " }],
    [{ ...question, options: [] }], [{ ...question, options: [question.options[0], question.options[0]] }],
    [question, { ...question, id: "other", options: [{ value: " ", label: "Label" }] }],
    [question, { ...question, id: "other", options: [{ value: "value", label: " " }] }],
  ];
  for (const questions of invalid) {
    const f = fixture([]);
    await assert.rejects(() => f.run(questions));
    assert.equal(f.calls.length, 0);
  }
  const f = fixture([{ kind: "select", answer: "not an offered choice" }]);
  await assert.rejects(() => f.run(), /Onbekende keuze/);
});

test("headless mode fails explicitly without answering", async () => {
  const f = fixture([], undefined, false);
  await assert.rejects(() => f.run(), /interactieve Pi/);
  assert.equal(f.calls.length, 0);
});

test("abort before and during either dialog never submits answers", async () => {
  const f = fixture([], AbortSignal.abort());
  assert.equal((await f.run()).details.cancelled, true);
  assert.equal(f.calls.length, 0);
  for (const kind of ["select", "input"]) {
    const controller = new AbortController();
    const steps = kind === "input" ? [{ kind: "select", answer: 2 }] : [];
    steps.push({ kind, run: () => { controller.abort(); return "ignored"; } });
    const g = fixture(steps, controller.signal);
    assert.deepEqual((await g.run()).details, { cancelled: true, answers: [] });
    g.done();
  }
});

test("renderers handle partial calls, errors, cancelled and successful results", async () => {
  const theme = { fg: (_color, text) => text, bold: text => text };
  assert.ok(tool.renderCall({}, theme).render(40).length);
  const f = fixture([{ kind: "select", answer: 0 }]);
  const result = await f.run();
  for (const r of [result, { details: { cancelled: true, answers: [] } }, { content: [{ type: "text", text: "Error" }] }]) {
    assert.ok(tool.renderResult(r, {}, theme).render(20).length);
  }
});

test("package exports questionnaire and skill preserves intake assets and safety instructions", async () => {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  assert.ok(pkg.pi.extensions.includes("./.pi/extensions/questionnaire.ts"));
  assert.ok(pkg.pi.skills.includes("./.pi/skills"));
  const skillDir = join(root, ".pi/skills/questionnaire");
  const skill = await readFile(join(skillDir, "SKILL.md"), "utf8");
  for (const reference of ["references/intakes.md", "assets/opdracht-samenvatting.md"]) {
    assert.ok(skill.includes(reference));
    await access(join(skillDir, reference));
  }
  for (const pattern of [/tool_search/, /maximaal 8 vragen en 8 opties/, /Per vraag is één optie/, /cancelled: true/, /gedeeltelijke antwoorden niet als definitief/, /Print\/JSON-modus/, /geen toestemming voor wijzigingen, commits/]) {
    assert.match(skill, pattern);
  }
  assert.ok(!skill.includes("Gebruik gewone chattekst; veronderstel geen interactieve vragenlijsttool"));
});
