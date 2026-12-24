-- =========================================================
-- Filtro: prolog.lua
-- Blocos de código Prolog executáveis no navegador (SWI-Prolog em WebAssembly).
--
-- Uso no .qmd:
--
--   ```{.prolog .executavel programa="familia" consulta="avo(tom, X)"}
--   pai(tom, bob).
--   avo(X, Z) :- pai(X, Y), pai(Y, Z).
--   ```
--
-- Atributos (todos opcionais):
--   programa  nome do programa; blocos com o mesmo nome se acumulam na ordem
--             do capítulo (o bloco executa o seu código e o dos anteriores)
--   consulta  consulta sugerida, mostrada já preenchida (sem "?-" e sem ".")
--
-- HTML: o bloco ganha editor, campo de consulta e área de resultados.
--   O programa pode declarar renderizadores como no SWISH, por exemplo
--   ":- use_rendering(chess).", e as respostas aparecem desenhadas
--   (chess, sudoku, table e graphviz; ver prolog/livro-prolog.js).
-- PDF/EPUB/DOCX (formatos sem JavaScript): o bloco é impresso normalmente, seguido da consulta sugerida.
-- =========================================================

local ENGINE_DEFAULT = "https://cdn.jsdelivr.net/npm/swipl-wasm@8.3.1/dist/swipl/swipl-bundle.js"
local engine_url = ENGINE_DEFAULT
local viz_url = nil   -- Viz.js (Graphviz); sem configuração, o padrão fica no livro-prolog.js
local dependency_added = false

local function read_meta(meta)
  if meta["prolog-engine"] then
    engine_url = pandoc.utils.stringify(meta["prolog-engine"])
  end
  if meta["prolog-viz"] then
    viz_url = pandoc.utils.stringify(meta["prolog-viz"])
  end
  return meta
end

local function add_dependency()
  if dependency_added then return end
  dependency_added = true
  quarto.doc.add_html_dependency({
    name = "livro-prolog",
    version = "1.0.0",
    scripts = { "prolog/livro-prolog.js" },
    stylesheets = { "prolog/livro-prolog.css" },
    meta = { ["prolog-engine"] = engine_url, ["prolog-viz"] = viz_url }
  })
end

local function remove_class(classes, name)
  local result = {}
  for _, c in ipairs(classes) do
    if c ~= name then table.insert(result, c) end
  end
  return result
end

local function code_block(el)
  if not (el.classes:includes("prolog") and el.classes:includes("executavel")) then
    return nil
  end

  local programa = el.attributes["programa"] or ""
  local consulta = el.attributes["consulta"] or ""
  local clean = pandoc.CodeBlock(el.text, pandoc.Attr("", remove_class(el.classes, "executavel"), {}))

  if quarto.doc.is_format("html:js") then
    add_dependency()
    local attrs = {}
    if programa ~= "" then attrs["programa"] = programa end
    if consulta ~= "" then attrs["consulta"] = consulta end
    return pandoc.Div({ clean }, pandoc.Attr(el.identifier or "", { "pl-bloco" }, attrs))
  end

  -- Formatos impressos: código + consulta sugerida.
  local blocks = { clean }
  if consulta ~= "" then
    local q = consulta:gsub("^%s*%?%-%s*", ""):gsub("%s*%.%s*$", "")
    local linha = pandoc.List({
      pandoc.Emph({ pandoc.Str("Consulta:") }), pandoc.Space(),
      pandoc.Code("?- " .. q .. ".")
    })
    -- Justificada, uma consulta longa passaria da margem do PDF.
    if quarto.doc.is_format("pdf") then
      linha:insert(1, pandoc.RawInline("latex", "{\\raggedright "))
      linha:insert(pandoc.RawInline("latex", "\\par}"))
    end
    table.insert(blocks, pandoc.Para(linha))
  end
  return blocks
end

return {
  { Meta = read_meta },
  { CodeBlock = code_block }
}
