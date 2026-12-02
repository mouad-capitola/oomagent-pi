import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

// Native Pi dialogs handle keyboard navigation, scrolling, focus and cancellation.
const Parameters = Type.Object({
  questions: Type.Array(Type.Object({
    id: Type.String({ minLength: 1, maxLength: 64, description: "Unique question identifier" }),
    label: Type.Optional(Type.String({ maxLength: 80, description: "Short question label" })),
    prompt: Type.String({ minLength: 1, maxLength: 500, description: "Question shown to the user" }),
    options: Type.Array(Type.Object({
      value: Type.String({ minLength: 1, maxLength: 100, description: "Unique option value within this question" }),
      label: Type.String({ minLength: 1, maxLength: 160, description: "Visible option text" }),
      description: Type.Optional(Type.String({ maxLength: 240 })),
    }), { minItems: 1, maxItems: 8 }),
    allowOther: Type.Optional(Type.Boolean({ description: "Allow a custom answer; defaults to true" })),
  }), { minItems: 1, maxItems: 8, description: "Questions to ask sequentially; one choice per question" }),
});

interface Answer {
  id: string;
  value: string;
  label: string;
  wasCustom: boolean;
}

interface Result {
  cancelled: boolean;
  answers: Answer[];
}

function cancelledResult() {
  return {
    content: [{ type: "text" as const, text: "Vragenlijst geannuleerd. Er zijn geen antwoorden ingediend. Stop; kies niets namens de gebruiker." }],
    details: { cancelled: true, answers: [] } as Result,
    terminate: true,
  };
}

export default function questionnaire(pi: ExtensionAPI) {
  pi.registerTool({
    name: "questionnaire",
    label: "Vragenlijst",
    description: "Ask the user questions using real selectable options in Pi. Vragenlijst, questionnaire, questionair, keuzemenu: use for requirements and preferences, not a numbered chat list. One choice per question, optional custom answer. Cancel never means consent.",
    promptSnippet: "Stel vragen met selecteerbare opties in Pi",
    promptGuidelines: [
      "Use questionnaire when the user asks for an interactive questionnaire or selectable options. Ask only necessary questions and never invent the user's selections.",
      "Call questionnaire separately from other tools; wait for its result before acting on the answers. If cancelled, stop instead of reopening it.",
    ],
    // Match this package's lazy-tool setup: the skill discovers this tool on demand.
    exposure: "deferred",
    executionMode: "sequential",
    parameters: Parameters,

    async execute(_id, params, signal, _onUpdate, ctx) {
      if (signal?.aborted) return cancelledResult();
      if (!ctx.hasUI) {
        throw new Error("Questionnaire vereist interactieve Pi of een RPC-client met dialoogondersteuning. Er is niets geselecteerd.");
      }
      // Validate the entire batch before showing any question.
      if (!params.questions.length || params.questions.length > 8) {
        throw new Error("Geef 1 tot 8 vragen op.");
      }
      const ids = new Set<string>();
      for (const q of params.questions) {
        if (!q.id.trim() || !q.prompt.trim() || ids.has(q.id)) {
          throw new Error("Elke vraag moet een unieke id en niet-lege vraagtekst hebben.");
        }
        ids.add(q.id);
        if (!q.options.length || q.options.length > 8) {
          throw new Error(`Vraag ${q.id}: geef 1 tot 8 opties op.`);
        }
        const values = new Set<string>();
        for (const option of q.options) {
          if (!option.value.trim() || !option.label.trim() || values.has(option.value)) {
            throw new Error(`Vraag ${q.id}: opties moeten unieke waarden en niet-lege labels hebben.`);
          }
          values.add(option.value);
        }
      }

      const answers: Answer[] = [];
      for (const [index, q] of params.questions.entries()) {
        const title = `${index + 1}/${params.questions.length}${q.label ? ` · ${q.label}` : ""}\n${q.prompt}`;
        const choices = q.options.map((o, i) => `${i + 1}. ${o.label}${o.description ? ` — ${o.description}` : ""}`);
        if (q.allowOther !== false) choices.push(`${choices.length + 1}. Anders, zelf invullen…`);

        while (true) {
          if (signal?.aborted) return cancelledResult();
          const selected = await ctx.ui.select(title, choices, { signal });
          if (signal?.aborted || selected === undefined) return cancelledResult();
          const selectedIndex = choices.indexOf(selected);
          if (selectedIndex < 0) throw new Error("Onbekende keuze ontvangen; er is niets ingediend.");

          if (selectedIndex < q.options.length) {
            const option = q.options[selectedIndex];
            answers.push({ id: q.id, value: option.value, label: option.label, wasCustom: false });
            break;
          }

          const custom = await ctx.ui.input(q.prompt, "Typ je antwoord (Esc = terug naar opties)", { signal });
          if (signal?.aborted) return cancelledResult();
          if (custom === undefined) continue;
          const text = custom.trim();
          if (!text || text.length > 1000) {
            ctx.ui.notify("Vul een antwoord van 1 tot 1000 tekens in.", "warning");
            continue;
          }
          answers.push({ id: q.id, value: text, label: text, wasCustom: true });
          break;
        }
      }

      // Bound model-facing output: max. 8 answers, custom values max. 1000 characters.
      // Do not duplicate custom text in both value and label in the model-facing JSON.
      return {
        content: [{ type: "text" as const, text: JSON.stringify({
          cancelled: false,
          answers: answers.map((a) => ({
            id: a.id, value: a.value, ...(a.wasCustom ? {} : { label: a.label }), wasCustom: a.wasCustom,
          })),
        }, null, 2) }],
        details: { cancelled: false, answers } as Result,
      };
    },

    renderCall(args, theme) {
      const count = Array.isArray(args.questions) ? args.questions.length : 0;
      return new Text(theme.fg("toolTitle", theme.bold("Vragenlijst")) + theme.fg("muted", ` · ${count} ${count === 1 ? "vraag" : "vragen"}`), 0, 0);
    },

    renderResult(result, _options, theme) {
      const details = result.details as Result | undefined;
      if (!details) {
        return new Text(result.content.filter((c) => c.type === "text").map((c) => c.text).join("\n"), 0, 0);
      }
      if (details.cancelled) return new Text(theme.fg("warning", "Vragenlijst geannuleerd"), 0, 0);
      return new Text(details.answers.map((a) => `${theme.fg("success", "✓")} ${a.id}: ${a.label}`).join("\n"), 0, 0);
    },
  });
}
