/*
 * livro-prolog.js
 * Transforma os blocos .pl-bloco (gerados pelo filtro prolog.lua) em editores
 * executáveis com SWI-Prolog compilado para WebAssembly (swipl-wasm).
 *
 * - O motor é carregado só no primeiro uso (≈ 6 MB, depois fica em cache).
 * - Blocos com o mesmo "programa" se acumulam na ordem da página.
 * - Cada programa roda em um módulo próprio, sem interferir nos outros.
 * - Laços infinitos são interrompidos por um limite de inferências.
 * - Renderizadores, como no SWISH: um programa com ":- use_rendering(chess)."
 *   mostra as respostas desenhadas. Há quatro: chess (lista de N inteiros),
 *   sudoku (lista de N listas, N = 4, 9 ou 16), table (lista de listas ou de
 *   termos) e graphviz (digraph([...]), graph([...]) ou dot("..."), com os
 *   mesmos termos aceitos pelo SWISH; neato(...), circo(...) etc. escolhem
 *   outro programa de layout). O Viz.js,
 *   usado pelo graphviz, só é baixado quando algum grafo precisa ser desenhado.
 */
(function () {
  "use strict";

  const INFERENCE_LIMIT = 20000000;
  const MAX_SOLUTIONS = 100;
  const DEFAULT_ENGINE = "https://cdn.jsdelivr.net/npm/swipl-wasm@8.3.1/dist/swipl/swipl-bundle.js";
  const DEFAULT_VIZ = "https://cdn.jsdelivr.net/npm/@viz-js/viz@3.32.0/dist/viz-global.js";

  // Código Prolog auxiliar: carrega programas, executa consultas e descreve em JSON
  // os valores que um renderizador declarado com use_rendering/1,2 sabe desenhar.
  const HELPER = `
:- module(livro, [livro_load/2, livro_solve/5]).
:- dynamic rendering/3.

% Renderizadores declarados pelo programa, como no SWISH:
%   :- use_rendering(chess).
%   :- use_rendering(table, [header(nome-idade)]).
user:use_rendering(R) :- livro:declare_rendering(R, []).
user:use_rendering(R, Opts) :- livro:declare_rendering(R, Opts).

declare_rendering(R, Opts) :-
    prolog_load_context(module, M),
    assertz(rendering(M, R, Opts)).

% Recarregar um arquivo não apaga as cláusulas criadas com assert: cada execução
% começa com a base dinâmica vazia, como no SWISH, e só com o que está no texto.
livro_load(M, File) :-
    retractall(rendering(M, _, _)),
    forall(( current_predicate(M:Nome/Ar),
             functor(H, Nome, Ar),
             predicate_property(M:H, dynamic),
             \\+ predicate_property(M:H, imported_from(_)) ),
           retractall(M:H)),
    M:consult(File).

livro_solve(M, Text, Bindings, Renders, Status) :-
    term_string(G, Text, [variable_names(Vs), module(M)]),   % operadores do programa
    (   catch(call_with_inference_limit(M:G, ${INFERENCE_LIMIT}, R), E,
              ( termina_linha, throw(E) ))
    *-> termina_linha
    ;   termina_linha, fail
    ),
    flush_output(user_error),
    (   R == inference_limit_exceeded
    ->  Status = limite, Bindings = [], Renders = []
    ;   Status = R,
        findall(S-J,
                (   member(N=V, Vs),
                    \\+ sub_atom(N, 0, _, _, '_'),
                    nonvar(V),
                    format(string(S), "~w = ~W", [N, V, [quoted(true), portray(true), max_depth(60), module(M)]]),
                    render_json(M, V, J)
                ),
                Pairs),
        pairs_keys_values(Pairs, Bindings, Renders)
    ).

% Termina a linha deixada em aberto por write/1, como faz o interpretador.
% O swipl-wasm entrega a saída linha por linha: sem isso, o texto só
% apareceria junto com a próxima saída.
termina_linha :-
    (   line_position(user_output, Col), Col > 0
    ->  nl
    ;   true
    ),
    flush_output.

% Descrição JSON do desenho do valor, ou "" se nenhum renderizador se aplica.
render_json(M, V, J) :-
    (   rendering(M, R, Opts),
        catch(render(R, V, Opts, J), _, fail)
    ->  true
    ;   J = ""
    ).

% ---- chess: lista de N inteiros em 1..N; o I-ésimo é a coluna da rainha da linha I (como no SWISH)
render(chess, L, _, J) :-
    is_list(L), length(L, N), N > 0, N =< 32,
    forall(member(X, L), (var(X) ; integer(X), between(1, N, X))),
    maplist(cell_json, L, Cs),
    atomic_list_concat(Cs, ',', A),
    format(string(J), '{"type":"chess","cols":[~w]}', [A]).

% ---- sudoku: lista de N listas de N elementos (N = 4, 9 ou 16); variáveis são casas vazias
render(sudoku, Rows, _, J) :-
    is_list(Rows), length(Rows, N), memberchk(N, [4, 9, 16]),
    maplist(sudoku_row(N), Rows, RJs),
    atomic_list_concat(RJs, ',', A),
    format(string(J), '{"type":"sudoku","rows":[~w]}', [A]).

% ---- table: lista de listas, ou lista de termos com o mesmo functor (inclusive pares K-V)
render(table, Rows, Opts, J) :-
    is_list(Rows), Rows = [First|_], length(Rows, NR), NR =< 1000,
    row_shape(First, Shape),
    forall(member(Row, Rows), row_shape(Row, Shape)),
    maplist(row_json, Rows, RJs),
    atomic_list_concat(RJs, ',', A),
    (   memberchk(header(H), Opts), header_cells(H, HC),
        row_shape(First, _), row_cells(First, FC), same_length(HC, FC)
    ->  maplist(text_json(plain), HC, HJs), atomic_list_concat(HJs, ',', HA),
        format(string(HJ), "[~w]", [HA])
    ;   HJ = "null"
    ),
    format(string(J), '{"type":"table","header":~w,"rows":[~w]}', [HJ, A]).

% ---- graphviz: como no SWISH. digraph(Declarações), graph(Declarações), com uma
%      lista de opções opcional antes ([strict] ou [strict, Id]); dot(Texto) ou
%      dot(Grafo); neato(...), circo(...) etc. escolhem outro programa de layout.
render(graphviz, G, _, J) :-
    graph_term(G, Engine, Dot),
    text_json(plain, Engine, EJ),
    text_json(plain, Dot, DJ),
    format(string(J), '{"type":"graphviz","engine":~w,"dot":~w}', [EJ, DJ]).

cell_json(X, null) :- var(X), !.
cell_json(X, X).

sudoku_row(N, Row, RJ) :-
    is_list(Row), length(Row, N),
    forall(member(X, Row), (var(X) ; integer(X), between(1, N, X))),
    maplist(cell_json, Row, Cs),
    atomic_list_concat(Cs, ',', A),
    format(string(RJ), "[~w]", [A]).

row_shape(Row, list(N)) :- is_list(Row), !, length(Row, N), N > 0.
row_shape(Row, term(F, N)) :- compound(Row), compound_name_arity(Row, F, N), N > 0.

row_cells(Row, Row) :- is_list(Row), !.
row_cells(Row, Cells) :- compound_name_arguments(Row, _, Cells).

header_cells(H, H) :- is_list(H), !.
header_cells(H, Cells) :- compound(H), compound_name_arguments(H, _, Cells).

row_json(Row, RJ) :-
    row_cells(Row, Cells),
    maplist(text_json(quoted), Cells, CJs),
    atomic_list_concat(CJs, ',', A),
    format(string(RJ), "[~w]", [A]).

% text_json(+Modo, +Termo, -JSON): o termo como texto, em uma string JSON.
text_json(Mode, T, J) :-
    (   string(T) , Mode == plain -> S = T
    ;   Mode == plain -> format(string(S), "~w", [T])
    ;   format(string(S), "~W", [T, [quoted(true), portray(true), max_depth(20)]])
    ),
    string_codes(S, Cs),
    maplist(json_escape, Cs, Ls),
    append(Ls, Body),
    append([[34], Body, [34]], All),
    string_codes(J, All).

json_escape(34, [92, 34]) :- !.
json_escape(92, [92, 92]) :- !.
json_escape(10, [92, 110]) :- !.
json_escape(9, [92, 116]) :- !.
json_escape(13, [92, 114]) :- !.
json_escape(C, [32]) :- C < 32, !.
json_escape(C, [C]).

graph_term(T, Engine, Dot) :-
    compound(T),
    compound_name_arguments(T, Engine, [Data]),
    memberchk(Engine, [dot, neato, fdp, sfdp, twopi, circo, osage, patchwork]), !,
    (   atomic(Data)
    ->  Dot = Data
    ;   graph_dot(Data, Dot)
    ).
graph_term(T, dot, Dot) :-
    graph_dot(T, Dot).

graph_dot(T, Dot) :-
    graph_parts(T, Kind, Opts, Stmts),
    is_list(Opts), is_list(Stmts),
    with_output_to(string(Dot), write_graph(Kind, Opts, Stmts)).

graph_parts(digraph(S), digraph, [], S).
graph_parts(digraph(O, S), digraph, O, S).
graph_parts(graph(S), graph, [], S).
graph_parts(graph(O, S), graph, O, S).

write_graph(Kind, Opts, Stmts) :-
    ( memberchk(strict, Opts) -> write('strict ') ; true ),
    write(Kind), write(' '),
    ( Opts = [strict, Id] -> dot_id(Id), write(' ') ; true ),
    write('{'), nl,
    ( Kind == digraph -> Op = ' -> ' ; Op = ' -- ' ),
    forall(member(S, Stmts), dot_stmt(S, Op)),
    write('}'), nl.

dot_stmt(Var, _) :- var(Var), !, fail.
dot_stmt(subgraph(S), Op) :- is_list(S), !, write('subgraph '), dot_block(S, Op).
dot_stmt(subgraph(N, S), Op) :- is_list(S), !, write('subgraph '), dot_id(N), write(' '), dot_block(S, Op).
dot_stmt(group(S), Op) :- is_list(S), !, dot_block(S, Op).
dot_stmt(graph(A), _) :- is_list(A), !, write(graph), dot_attrs(A), dot_end.
dot_stmt(node(A), _) :- is_list(A), !, write(node), dot_attrs(A), dot_end.
dot_stmt(edge(A), _) :- is_list(A), !, write(edge), dot_attrs(A), dot_end.
dot_stmt(edge(E, A), Op) :- !, dot_edge(E, Op), dot_attrs(A), dot_end.
dot_stmt(node(N, A), _) :- !, dot_id(N), dot_attrs(A), dot_end.
dot_stmt(K = V, _) :- !, write(K), write('='), dot_value(V), dot_end.
dot_stmt(E, Op) :- edge_term(E), !, dot_edge(E, Op), dot_end.
dot_stmt(Id, _) :- dot_id(Id), dot_end.

dot_block(S, Op) :-
    write('{'), nl,
    forall(member(X, S), dot_stmt(X, Op)),
    write('}'), nl.

dot_end :- write(';'), nl.

edge_term(_ -> _).
edge_term(_ - _).

% Cadeias como a->b->c e a-b-c.
dot_edge(A -> B, Op) :- !, dot_end_point(A, Op), write(Op), dot_end_point(B, Op).
dot_edge(A - B, Op) :- dot_end_point(A, Op), write(Op), dot_end_point(B, Op).

dot_end_point(X, Op) :- nonvar(X), edge_term(X), !, dot_edge(X, Op).
dot_end_point(X, _) :- dot_id(X).

dot_attrs([]) :- !.
dot_attrs(Attrs) :-
    is_list(Attrs),
    write(' ['),
    forall(nth1(I, Attrs, A),
           ( ( I > 1 -> write(', ') ; true ), dot_attr(A) )),
    write(']').

dot_attr(K = V) :- !, write(K), write('='), dot_value(V).
dot_attr(T) :- compound(T), compound_name_arguments(T, K, [V]), !, write(K), write('='), dot_value(V).
dot_attr(T) :- write(T).

dot_value(V) :- number(V), !, write(V).
dot_value(V) :- dot_id(V).

dot_id(X) :- number(X), !, write(X).
dot_id(X) :-
    format(string(S), "~w", [X]),
    string_codes(S, Cs),
    maplist(dot_escape, Cs, Ls),
    append(Ls, Body),
    atom_codes(A, Body),
    write('"'), write(A), write('"').

dot_escape(34, [92, 34]) :- !.
dot_escape(10, [92, 110]) :- !.
dot_escape(C, [C]).
`;

  let enginePromise = null;
  let sink = null;            // função que recebe a saída de write/format
  let openQuery = null;       // consulta com soluções pendentes (para "Próxima")
  let moduleCounter = 0;

  // ---------- Motor ----------

  function metaUrl(name, fallback) {
    const meta = document.querySelector('meta[name="' + name + '"]');
    return (meta && meta.content) || fallback;
  }

  function loadScript(src, what) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("não foi possível baixar " + what + " (" + src + ")"));
      document.head.appendChild(s);
    });
  }

  function engine() {
    if (!enginePromise) {
      enginePromise = (async () => {
        if (typeof SWIPL === "undefined") await loadScript(metaUrl("prolog-engine", DEFAULT_ENGINE), "o SWI-Prolog");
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

  // ---------- Renderizadores ----------

  let vizPromise = null;

  function viz() {
    if (!vizPromise) {
      vizPromise = (async () => {
        if (typeof Viz === "undefined") await loadScript(metaUrl("prolog-viz", DEFAULT_VIZ), "o Graphviz (Viz.js)");
        return Viz.instance();
      })();
      vizPromise.catch(() => { vizPromise = null; });
    }
    return vizPromise;
  }

  function renderChess(spec) {
    const n = spec.cols.length;
    const board = el("div", { class: "pl-chess", role: "img", "aria-label": "Tabuleiro " + n + "×" + n });
    board.style.setProperty("--n", n);
    board.style.setProperty("--cell", (n <= 8 ? 30 : Math.max(12, Math.floor(260 / n))) + "px");
    for (let row = 1; row <= n; row++) {
      for (let col = 0; col < n; col++) {
        const cell = el("span", { class: "pl-sq" + ((row + col) % 2 ? " pl-dark" : "") });
        if (spec.cols[row - 1] === col + 1) cell.textContent = "♛";  // linha 1 em cima, como no SWISH
        board.append(cell);
      }
    }
    return board;
  }

  function renderSudoku(spec) {
    const n = spec.rows.length, box = Math.round(Math.sqrt(n));
    const table = el("table", { class: "pl-sudoku" });
    spec.rows.forEach((row, r) => {
      const tr = el("tr");
      row.forEach((v, c) => {
        const td = el("td", {}, v === null ? "" : String(v));
        if (c % box === 0 && c > 0) td.classList.add("pl-box-left");
        if (r % box === 0 && r > 0) td.classList.add("pl-box-top");
        tr.append(td);
      });
      table.append(tr);
    });
    return table;
  }

  function renderTable(spec) {
    const table = el("table", { class: "pl-table" });
    if (spec.header) table.append(el("thead", {}, el("tr", {}, ...spec.header.map(h => el("th", {}, h)))));
    const tbody = el("tbody");
    for (const row of spec.rows) tbody.append(el("tr", {}, ...row.map(c => el("td", {}, c))));
    table.append(tbody);
    return table;
  }

  function renderGraphviz(spec) {
    const box = el("div", { class: "pl-graph" }, el("span", { class: "pl-render-info" }, "Desenhando o grafo..."));
    viz()
      .then(v => box.replaceChildren(v.renderSVGElement(spec.dot, { engine: spec.engine || "dot" })))
      .catch(err => box.replaceChildren(el("span", { class: "pl-render-info" },
        "Não foi possível desenhar o grafo: " + (err.message || err))));
    return box;
  }

  const RENDERERS = { chess: renderChess, sudoku: renderSudoku, table: renderTable, graphviz: renderGraphviz };

  /** Desenho de um valor, com um botão para alternar com o texto. Null se não houver. */
  function renderView(json, text) {
    let spec;
    try { spec = JSON.parse(json); } catch (e) { return null; }
    const draw = RENDERERS[spec.type];
    if (!draw) return null;
    const drawing = el("div", { class: "pl-render-body" }, draw(spec));
    const plain = el("div", { class: "pl-render-text" }, text.slice(text.indexOf(" = ") + 3));
    plain.hidden = true;
    const toggle = el("button", { type: "button", class: "pl-render-toggle" }, "texto");
    toggle.addEventListener("click", () => {
      plain.hidden = !plain.hidden;
      drawing.hidden = !drawing.hidden;
      toggle.textContent = plain.hidden ? "texto" : "desenho";
    });
    return el("div", { class: "pl-render" }, toggle, drawing, plain);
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

    /** Escreve uma resposta; valores com renderizador aparecem desenhados. */
    writeAnswer(bindings, renders, end) {
      if (!bindings.length) { this.write("true" + end, "answer"); return; }
      bindings.forEach((text, i) => {
        const sep = i < bindings.length - 1 ? ",\n" : end;
        const view = renders[i] ? renderView(renders[i], text) : null;
        if (!view) { this.write(text + sep, "answer"); return; }
        this.write(text.slice(0, text.indexOf(" = ") + 3), "answer");
        this.output.append(view);
        this.write(sep.trimStart(), "answer");
      });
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
        const loaded = swipl.prolog.query("livro:livro_load(M, F)", { M: mod, F: file }).once();
        if (loaded && loaded.error) this.write("Erro ao carregar: " + loaded.message + "\n", "err");

        if (!query) {
          this.write("Programa carregado. Digite uma consulta após ?-\n", "info");
          return;
        }
        this.write("?- " + query + ".\n", "echo");
        openQuery = { block: this, query: swipl.prolog.query("livro:livro_solve(M, T, B, R, S)", { M: mod, T: query }) };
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
        const renders = Array.isArray(value.R) ? value.R.map(String) : [];
        const last = value.S === "!" || step.done;
        this.writeAnswer(bindings, renders, last ? ".\n" : " ;\n");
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
