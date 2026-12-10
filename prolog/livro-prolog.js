/*
 * livro-prolog.js
 * Transforma os blocos .pl-bloco (gerados pelo filtro prolog.lua) em editores
 * executáveis com SWI-Prolog compilado para WebAssembly (swipl-wasm).
 *
 * - O motor é carregado só no primeiro uso (≈ 6 MB, depois fica em cache).
 * - Blocos com o mesmo "programa" se acumulam na ordem da página.
 * - Cada programa roda em um módulo próprio, sem interferir nos outros.
 * - Laços infinitos são interrompidos por um limite de inferências.
 */
(function () {
  "use strict";

  const INFERENCE_LIMIT = 20000000;
  const MAX_SOLUTIONS = 100;
  const DEFAULT_ENGINE = "https://cdn.jsdelivr.net/npm/swipl-wasm@8.3.1/dist/swipl/swipl-bundle.js";

  // Predicado auxiliar: executa a consulta em um módulo e devolve as respostas como texto.
  const HELPER = `
:- module(livro, [livro_solve/4]).
livro_solve(M, Text, Bindings, Status) :-
    term_string(G, Text, [variable_names(Vs)]),
    call_with_inference_limit(M:G, ${INFERENCE_LIMIT}, R),
    flush_output, flush_output(user_error),
    (   R == inference_limit_exceeded
    ->  Status = limite, Bindings = []
    ;   Status = R,
        findall(S,
                (   member(N=V, Vs),
                    \\+ sub_atom(N, 0, _, _, '_'),
                    nonvar(V),
                    format(string(S), "~w = ~W", [N, V, [quoted(true), portray(true), max_depth(60)]])
                ),
                Bindings)
    ).
`;

  let enginePromise = null;
  let sink = null;            // função que recebe a saída de write/format
  let openQuery = null;       // consulta com soluções pendentes (para "Próxima")
  let moduleCounter = 0;

  // ---------- Motor ----------

  function engineUrl() {
    const meta = document.querySelector('meta[name="prolog-engine"]');
    return (meta && meta.content) || DEFAULT_ENGINE;
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("não foi possível baixar o SWI-Prolog (" + src + ")"));
      document.head.appendChild(s);
    });
  }

  function engine() {
    if (!enginePromise) {
      enginePromise = (async () => {
        if (typeof SWIPL === "undefined") await loadScript(engineUrl());
        const swipl = await SWIPL({
          arguments: ["-q"],
          print: text => sink && sink(text + "\n", "out"),
          printErr: text => sink && sink(text + "\n", "err")
        });
        swipl.FS.mkdir("/livro");
        swipl.FS.writeFile("/livro/livro.pl", HELPER);
        swipl.prolog.query("consult('/livro/livro.pl')").once();
        return swipl;
      })();
      enginePromise.catch(() => { enginePromise = null; });
    }
    return enginePromise;
  }

  function closeOpenQuery() {
    if (openQuery) {
      try { openQuery.query.close(); } catch (e) { /* já encerrada */ }
      openQuery.block.setMoreEnabled(false);
      openQuery = null;
    }
  }

  // ---------- Utilidades ----------

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of children) node.append(c);
    return node;
  }

  const nextFrame = () => new Promise(r => setTimeout(r, 20));

  function cleanQuery(text) {
    return text.trim().replace(/^\?-\s*/, "").replace(/\.\s*$/, "").trim();
  }

  // ---------- Blocos ----------

  const blocks = [];

  class Bloco {
    constructor(div, index) {
      this.div = div;
      this.programa = div.dataset.programa || "";
      this.pre = div.querySelector("pre");
      this.original = (div.querySelector("pre code") || this.pre).textContent.replace(/\n$/, "");
      this.source = this.original;
      // Cópia do código com destaque de sintaxe, para restaurar depois de editar.
      this.originalCode = (div.querySelector("pre code") || this.pre).cloneNode(true);
      this.editing = false;
      this.index = index;
      this.build();
    }

    build() {
      this.textarea = el("textarea", { class: "pl-editor", spellcheck: "false", "aria-label": "Código Prolog" });
      this.textarea.hidden = true;
      this.textarea.addEventListener("input", () => {
        this.source = this.textarea.value;
        this.autosize();
        this.refreshReset();
      });
      this.textarea.addEventListener("keydown", e => {
        if (e.key === "Tab") {
          e.preventDefault();
          const { selectionStart: a, selectionEnd: b, value } = this.textarea;
          this.textarea.value = value.slice(0, a) + "    " + value.slice(b);
          this.textarea.selectionStart = this.textarea.selectionEnd = a + 4;
          this.source = this.textarea.value;
        }
      });
      this.pre.after(this.textarea);

      this.btnEdit = el("button", { type: "button", class: "pl-btn", onclick: () => this.toggleEdit() }, "✎ Editar");
      this.btnReset = el("button", { type: "button", class: "pl-btn", onclick: () => this.reset(), title: "Voltar ao código original" }, "↺ Restaurar");
      this.btnReset.hidden = true;
      this.swish = el("a", { class: "pl-btn pl-link", target: "_blank", rel: "noopener", title: "Abrir este programa no SWISH" }, "SWISH ↗");
      const label = this.programa
        ? el("span", { class: "pl-tag", title: "Blocos com este nome são executados juntos" }, "programa: " + this.programa)
        : el("span", { class: "pl-tag" }, "Prolog");
      this.div.prepend(el("div", { class: "pl-toolbar" }, label, el("span", { class: "pl-spacer" }), this.btnEdit, this.btnReset, this.swish));

      this.input = el("input", {
        class: "pl-query",
        type: "text",
        spellcheck: "false",
        placeholder: "digite uma consulta, ex.: membro(X, [a, b])",
        "aria-label": "Consulta Prolog"
      });
      this.input.value = cleanQuery(this.div.dataset.consulta || "");
      this.input.addEventListener("keydown", e => {
        if (e.key === "Enter") { e.preventDefault(); this.run(); }
      });
      this.input.addEventListener("input", () => this.updateSwish());
      this.btnRun = el("button", { type: "button", class: "pl-btn pl-primary", onclick: () => this.run() }, "▶ Executar");
      this.btnNext = el("button", { type: "button", class: "pl-btn", onclick: () => this.next(1), title: "Próxima solução (como ; no Prolog)" }, "Próxima ;");
      this.btnAll = el("button", { type: "button", class: "pl-btn", onclick: () => this.next(MAX_SOLUTIONS), title: "Todas as soluções restantes" }, "Todas");
      this.setMoreEnabled(false);
      this.output = el("pre", { class: "pl-output", "aria-live": "polite" });
      this.output.hidden = true;
      this.div.append(
        el("div", { class: "pl-queryrow" }, el("span", { class: "pl-prompt" }, "?-"), this.input, this.btnRun, this.btnNext, this.btnAll),
        this.output
      );
      this.updateSwish();
    }

    autosize() {
      this.textarea.style.height = "auto";
      this.textarea.style.height = this.textarea.scrollHeight + 4 + "px";
    }

    toggleEdit() {
      this.editing = !this.editing;
      if (this.editing) {
        this.textarea.value = this.source;
        this.textarea.style.minHeight = this.pre.offsetHeight + "px";
      }
      this.pre.hidden = this.editing;
      this.textarea.hidden = !this.editing;
      this.btnEdit.textContent = this.editing ? "✓ Concluir" : "✎ Editar";
      if (this.editing) { this.autosize(); this.textarea.focus(); }
      this.refreshReset();
    }

    reset() {
      this.source = this.original;
      this.textarea.value = this.original;
      if (this.editing) this.toggleEdit();
      this.refreshReset();
      this.updateSwish();
    }

    refreshReset() {
      this.btnReset.hidden = this.source === this.original;
      this.div.classList.toggle("pl-modificado", this.source !== this.original);
      if (this.editing) return;
      // Fora da edição: código original com destaque, ou o texto editado.
      const code = this.pre.querySelector("code");
      if (this.source === this.original) code.replaceWith(this.originalCode.cloneNode(true));
      else code.textContent = this.source;
    }

    /** Blocos que formam o programa executado: os anteriores do mesmo programa + este. */
    parts() {
      if (!this.programa) return [this];
      return blocks.filter(b => b.programa === this.programa && b.index <= this.index);
    }

    program() {
      return this.parts().map(b => b.source).join("\n\n");
    }

    /** Traduz "arquivo.pl:L:C" das mensagens para a linha dentro do bloco correspondente. */
    explainLocation(text) {
      const parts = this.parts();
      return text
        .replace(/\[Thread main\] /g, "")
        .replace(/\/livro\/[\w]+\.pl:(\d+):(\d+):?/g, (match, line, col) => {
          let start = 1;
          for (const [k, part] of parts.entries()) {
            const lines = part.source.split("\n").length;
            const relative = Number(line) - start + 1;
            if (relative <= lines) {
              const where = part === this ? "deste bloco" : `do ${k + 1}º bloco do programa "${this.programa}"`;
              return `linha ${relative}, coluna ${col} ${where}:`;
            }
            start += lines + 1; // blocos separados por uma linha em branco
          }
          return match;
        });
    }

    moduleName() {
      if (!this.module) {
        const base = this.programa ? "prog_" + this.programa : "bloco_" + this.index;
        this.module = base.toLowerCase().replace(/[^a-z0-9_]/g, "_") + "_" + (++moduleCounter);
      }
      return this.module;
    }

    updateSwish() {
      const params = new URLSearchParams({ code: this.program() });
      const q = cleanQuery(this.input.value);
      if (q) params.set("q", q);
      this.swish.href = "https://swish.swi-prolog.org/?" + params.toString();
    }

    setMoreEnabled(on) {
      this.btnNext.disabled = !on;
      this.btnAll.disabled = !on;
    }

    clear() {
      this.output.hidden = false;
      this.output.replaceChildren();
    }

    write(text, kind) {
      if (kind === "err") text = this.explainLocation(text);
      this.output.hidden = false;
      const last = this.output.lastChild;
      if (last && last.dataset && last.dataset.kind === kind) last.textContent += text;
      else this.output.append(el("span", { class: "pl-" + kind, "data-kind": kind }, text));
      this.output.scrollTop = this.output.scrollHeight;
    }

    async run() {
      const query = cleanQuery(this.input.value);
      closeOpenQuery();
      this.clear();
      this.updateSwish();
      if (!enginePromise) this.write("Carregando o SWI-Prolog (só na primeira vez)...\n", "info");
      this.btnRun.disabled = true;
      await nextFrame();

      let swipl;
      try {
        swipl = await engine();
      } catch (err) {
        this.clear();
        this.write("Erro: " + err.message + "\nVerifique a conexão com a internet e tente novamente.\n", "err");
        this.btnRun.disabled = false;
        return;
      }
      this.clear();
      sink = (text, kind) => this.write(text, kind);

      try {
        // Carrega o programa no módulo do bloco (recarregar substitui as cláusulas).
        const mod = this.moduleName();
        const file = "/livro/" + mod + ".pl";
        swipl.FS.writeFile(file, this.program() + "\n");
        const loaded = swipl.prolog.query("M:consult(F)", { M: mod, F: file }).once();
        if (loaded && loaded.error) this.write("Erro ao carregar: " + loaded.message + "\n", "err");

        if (!query) {
          this.write("Programa carregado. Digite uma consulta após ?-\n", "info");
          return;
        }
        this.write("?- " + query + ".\n", "echo");
        openQuery = { block: this, query: swipl.prolog.query("livro:livro_solve(M, T, B, S)", { M: mod, T: query }) };
        this.next(1);
      } finally {
        this.btnRun.disabled = false;
      }
    }

    next(count) {
      if (!openQuery || openQuery.block !== this) return;
      sink = (text, kind) => this.write(text, kind);
      for (let i = 0; i < count; i++) {
        let step;
        try {
          step = openQuery.query.next();
        } catch (err) {
          this.write("Erro: " + (err.message || err) + "\n", "err");
          closeOpenQuery();
          return;
        }
        // swipl-wasm: falha = {done: true} sem valor; a última solução chega com
        // done: true e valor; erros chegam como {done: true, error: true, message}.
        if (step && step.error) {
          // A mensagem de erro geralmente já foi impressa pelo próprio Prolog.
          if (!this.output.textContent.includes(step.message)) this.write("Erro: " + step.message + "\n", "err");
          closeOpenQuery();
          return;
        }
        const value = step && step.value;
        if (!value || value.$tag !== "bindings") {
          this.write("false.\n", "false");
          closeOpenQuery();
          return;
        }
        if (value.S === "limite") {
          this.write("Execução interrompida: limite de " + INFERENCE_LIMIT.toLocaleString("pt-BR") +
            " inferências atingido (laço infinito?).\n", "err");
          closeOpenQuery();
          return;
        }
        const bindings = Array.isArray(value.B) ? value.B.map(String) : [];
        const last = value.S === "!" || step.done;
        this.write((bindings.length ? bindings.join(",\n") : "true") + (last ? ".\n" : " ;\n"), "answer");
        if (last) {
          closeOpenQuery();
          return;
        }
      }
      this.setMoreEnabled(true);
    }
  }

  function init() {
    document.querySelectorAll(".pl-bloco").forEach((div, i) => {
      blocks.push(new Bloco(div, i));
    });
    // Ao editar um bloco, os links do SWISH dos blocos seguintes do mesmo programa mudam.
    document.addEventListener("input", () => blocks.forEach(b => b.updateSwish()));
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
