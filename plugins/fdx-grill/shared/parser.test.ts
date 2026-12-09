import assert from "node:assert/strict";
import test from "node:test";
import { detectRecommendedOption, extractOptions, parseGrillMessage } from "./parser";

test("parses canonical grilling round with intro, options, recommendations, and separators", () => {
  const raw = `Já está tudo aberto:
- **Plane:** assumi o **ENG-1052**

Abaixo vai a primeira rodada.

---

❓ **Q1** - **Duração da sessão web**: hoje a sessão morre ao fechar a aba. Proposta: expira após X dias sem uso.

➡️ 30 dias sem uso e teto de 180 dias, o mesmo do refresh token.

---

❓ **Q2** - **Quem decide se a requisição está autenticada**:
- (a) A nossa sessão decide. A API renova o token a cada ~10 min.
- (b) A API guarda o access token e valida no Zitadel a cada requisição.

➡️ (a). É mais simples e permite revogar a sessão na hora.

---

Pode responder "aprovo Q1–Q2" ou indicar o que quer mudar.`;

  const parsed = parseGrillMessage(raw, { messageId: "m-1" });
  assert.ok(parsed);
  assert.equal(parsed.roundId, "msg:m-1");
  assert.match(parsed.intro, /Já está tudo aberto/);
  assert.match(parsed.outro, /Pode responder "aprovo Q1–Q2"/);
  assert.equal(parsed.questions.length, 2);

  const [q1, q2] = parsed.questions;
  assert.equal(q1.id, "Q1");
  assert.equal(q1.title, "Duração da sessão web");
  assert.match(q1.body, /hoje a sessão morre/);
  assert.deepEqual(q1.options, []);
  assert.equal(q1.recommendedOption, null);
  assert.match(q1.recommendation, /30 dias sem uso/);

  assert.equal(q2.id, "Q2");
  assert.equal(q2.title, "Quem decide se a requisição está autenticada");
  assert.equal(q2.options.length, 2);
  assert.deepEqual(q2.options[0], {
    key: "A",
    label: "A nossa sessão decide. A API renova o token a cada ~10 min.",
  });
  assert.deepEqual(q2.options[1], {
    key: "B",
    label: "A API guarda o access token e valida no Zitadel a cada requisição.",
  });
  assert.equal(q2.recommendedOption, "A");
  assert.match(q2.recommendation, /É mais simples/);
});

test("parses em-dash title inside bold + bare (a)/(b) lines + leading Grill heading", () => {
  const raw = `Contexto geral do Condfy.

## Grill, rodada 1 (proteções e escopo)

❓ **Q1 - De onde saem as requisições ao Condfy**: o Condfy recusou IP de nuvem. As opções:
(a) o worker chama direto, como no GEAR;
(b) toda chamada sai por um proxy fixo num IP brasileiro;
(c) rodar localmente sob demanda.

➡️ (b) — evita bloqueio de datacenter.`;

  const parsed = parseGrillMessage(raw);
  assert.ok(parsed);
  assert.equal(parsed.roundLabel, "Grill, rodada 1 (proteções e escopo)");
  assert.equal(parsed.intro, "Contexto geral do Condfy.");
  assert.equal(parsed.questions.length, 1);
  const q = parsed.questions[0];
  assert.equal(q.id, "Q1");
  assert.equal(q.title, "De onde saem as requisições ao Condfy");
  assert.deepEqual(
    q.options.map((o) => o.key),
    ["A", "B", "C"],
  );
  assert.equal(q.recommendedOption, "B");
  assert.equal(q.body, "o Condfy recusou IP de nuvem. As opções:");
});

test("parses single question with em-dash + question mark + inter-question callout blockquote", () => {
  const raw = `### Grill · rodada 1

❓ **Q1 — Para onde liga o atalho Portaria?**
➡️ **Recomendo** a fila de atendimento DBolt configurada para o condomínio.

> 🧠 **From Hindsight memory** — O vínculo entre interfone e porta já existe.

❓ **Q2 — O que fazer se a porta tiver vários interfones ativos?**
➡️ **Recomendo** ligar direto se houver um só.

Pode responder “aprovo Q1–Q2” ou indicar só os itens que quer mudar.`;

  const parsed = parseGrillMessage(raw);
  assert.ok(parsed);
  assert.equal(parsed.roundLabel, "Grill · rodada 1");
  assert.equal(parsed.questions.length, 2);
  assert.equal(parsed.questions[0].id, "Q1");
  assert.equal(parsed.questions[0].title, "Para onde liga o atalho Portaria?");
  assert.match(parsed.questions[0].callout ?? "", /From Hindsight memory/);
  assert.equal(parsed.questions[1].id, "Q2");
  assert.match(parsed.outro, /Pode responder/);
});

test("ignores grill templates inside fenced code blocks (skill docs false positive guard)", () => {
  const skillText = `Format a round like so:

\`\`\`
❓ **Q1** - **<question title>**: <question body>

➡️ <your recommended answer>

---

❓ **Q2** - **<question title>**: <question body>

➡️ <your recommended answer>
\`\`\`

Each round reshapes the tree.`;

  assert.equal(parseGrillMessage(skillText), null);
});

test("ignores normal assistant messages without grill structure", () => {
  assert.equal(parseGrillMessage("Here is the diff and summary of the PR."), null);
  assert.equal(parseGrillMessage("See Q1 results and Q2 revenue in the table below."), null);
});

test("keeps roundId stable across streaming chunks even without messageId", () => {
  const chunk1 = `❓ **Q34** - **Cache strategy**: choose between Redis and Postgres.\n\n➡️ Postgres`;
  const chunk2 = `${chunk1}\n\n---\n\n❓ **Q35** - **Retry policy**: exponential backoff?\n\n➡️ Yes`;

  const p1 = parseGrillMessage(chunk1, { streaming: true });
  const p2 = parseGrillMessage(chunk2, { streaming: true });
  assert.ok(p1);
  assert.ok(p2);
  assert.equal(p1.roundId, p2.roundId);
  assert.equal(p1.questions.length, 1);
  assert.equal(p2.questions.length, 2);
});

test("parses structured ```grill JSON blocks cleanly", () => {
  const raw = `Before we code:

\`\`\`grill
{
  "round": 2,
  "questions": [
    {
      "id": "Q34",
      "title": "Queue backend",
      "body": "Which queue should process webhooks?",
      "options": [
        { "key": "A", "label": "Postgres SKIP LOCKED" },
        { "key": "B", "label": "Redis Streams" }
      ],
      "recommendedOption": "A",
      "recommendation": "Keeps one database to operate."
    }
  ]
}
\`\`\`

Reply whenever ready.`;

  const parsed = parseGrillMessage(raw);
  assert.ok(parsed);
  assert.equal(parsed.roundLabel, "Grill · Round 2");
  assert.equal(parsed.intro, "Before we code:");
  assert.equal(parsed.outro, "Reply whenever ready.");
  assert.equal(parsed.questions[0].id, "Q34");
  assert.equal(parsed.questions[0].options.length, 2);
  assert.equal(parsed.questions[0].recommendedOption, "A");
});

test("extractOptions supports **A)**, **A** —, and Option A styles, and ignores single (a)", () => {
  const res1 = extractOptions("Choose:\n- **A)** Fast path\n- **B)** Safe path\n- **C)** Hybrid");
  assert.deepEqual(
    res1.options.map((o) => o.key),
    ["A", "B", "C"],
  );
  assert.equal(res1.body, "Choose:");

  const res2 = extractOptions("Only one item:\n- (a) Not a multiple choice list");
  assert.deepEqual(res2.options, []);
});

test("detectRecommendedOption matches PT and EN phrasing and ignores multi-option picks", () => {
  const opts = [
    { key: "A", label: "First" },
    { key: "B", label: "Second" },
  ];
  assert.equal(detectRecommendedOption("(a) — mais rápido", opts), "A");
  assert.equal(detectRecommendedOption("**Recomendo a opção B** por segurança.", opts), "B");
  assert.equal(detectRecommendedOption("Recommend B because it avoids locks.", opts), "B");
  assert.equal(detectRecommendedOption("(a) e (b). Podem ir juntos.", opts), null);
  assert.equal(detectRecommendedOption("A + B together", opts), null);
  assert.equal(detectRecommendedOption("Go with C", opts), null);
});

test("splits trailing outro prose after blank line without horizontal rule and balances bold option tags", () => {
  const raw = `Pra parar o aviso:

❓ **Q30** - Ajustar o build:
- **(A) Recomendada:** apagar agora os artefatos antigos.
- **(B)** passar a retenção pra 1 dia.

➡️ (a) e (b). O (b) entra como PR próprio.

O housekeeping está quase pronto:
- **Removido:** 9 worktrees.`;

  const parsed = parseGrillMessage(raw);
  assert.ok(parsed);
  assert.equal(parsed.questions.length, 1);
  const q = parsed.questions[0];
  assert.equal(q.options.length, 2);
  assert.equal(q.options[0].label, "**Recomendada:** apagar agora os artefatos antigos.");
  assert.equal(q.recommendedOption, null);
  assert.equal(q.recommendation, "(a) e (b). O (b) entra como PR próprio.");
  assert.match(parsed.outro, /O housekeeping está quase pronto/);
});
