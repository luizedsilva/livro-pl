-- =========================================================
-- Filtro: kdp-math.lua (usado só no perfil kdp, formatos EPUB e DOCX)
--
-- O conversor do Kindle não aceita bem MathML nem as fórmulas do Word
-- (OMML): uma célula de tabela só com fórmula vira "fórmula em destaque"
-- e sai com letras bem maiores que o texto. No EPUB e no DOCX do KDP:
--   * fórmulas inline viram texto comum, com as variáveis em itálico
--     (no EPUB, pelo html-math-method: plain; no DOCX, por este filtro);
--   * fórmulas em destaque ($$ ... $$), que usam aligned, array,
--     \frac etc., viram imagens PNG geradas com pdflatex.
-- =========================================================

local DPI = 220

local PREAMBULO = [[
\documentclass[border=3pt]{standalone}
\usepackage[T1]{fontenc}
\usepackage{amsmath,amssymb}
\begin{document}
$\displaystyle
]]

local FIM = [[
$
\end{document}
]]

local function renderiza(tex)
  -- linha em branco dentro de $...$ vira \par e quebra a compilação
  tex = tex:gsub("^%s+", ""):gsub("%s+$", ""):gsub("\n%s*\n", "\n")
  local nome = "formula-" .. pandoc.sha1(tex) .. ".png"
  if pandoc.mediabag.lookup(nome) then return nome end
  local png
  pandoc.system.with_temporary_directory("kdp-math", function(dir)
    local arq = dir .. "/f.tex"
    local f = io.open(arq, "w")
    f:write(PREAMBULO .. tex .. FIM)
    f:close()
    pandoc.pipe("pdflatex", { "-interaction=nonstopmode", "-halt-on-error",
                              "-output-directory", dir, arq }, "")
    pandoc.pipe("pdftoppm", { "-png", "-r", tostring(DPI), "-singlefile",
                              dir .. "/f.pdf", dir .. "/f" }, "")
    local img = io.open(dir .. "/f.png", "rb")
    png = img:read("a")
    img:close()
  end)
  pandoc.mediabag.insert(nome, "image/png", png)
  return nome
end

-- largura do PNG (cabeçalho IHDR), para fixar o tamanho no DOCX
local function largura_png(nome)
  local _, png = pandoc.mediabag.fetch(nome)
  local b1, b2, b3, b4 = png:byte(17, 20)
  return ((b1 * 256 + b2) * 256 + b3) * 256 + b4
end

-- fórmula inline -> texto Unicode com variáveis em itálico
local function como_texto(el)
  local html = pandoc.write(pandoc.Pandoc({ pandoc.Plain({ el }) }), "html")
  local doc = pandoc.read(html, "html")
  if #doc.blocks == 1 and doc.blocks[1].content then
    local ils = doc.blocks[1].content
    -- o leitor HTML devolve um Span com a classe "math"
    if #ils == 1 and ils[1].t == "Span" then ils = ils[1].content end
    -- o Pandoc põe o seletor U+FE0E depois de ↔; o Kindle mostra ↔ sem ele
    return ils:walk({
      Str = function(s) return pandoc.Str((s.text:gsub("\u{FE0E}", ""))) end,
    })
  end
  return nil
end

function Math(el)
  local epub = quarto.doc.is_format("epub")
  local docx = quarto.doc.is_format("docx")
  if not (epub or docx) then return nil end
  if el.mathtype ~= "DisplayMath" then
    if docx then return como_texto(el) end
    return nil
  end
  local nome = renderiza(el.text)
  local attr = pandoc.Attr("", { "formula" })
  if docx then
    -- no DOCX o tamanho vem do DPI da imagem; fixa a largura, 15% maior
    -- que a do pdflatex (10 pt) para acompanhar o corpo do texto
    attr.attributes.width = string.format("%.2fin", 1.15 * largura_png(nome) / DPI)
  end
  -- o título "formula" marca a imagem para o kdp-docx-sumario.py centralizá-la
  return pandoc.Image({ pandoc.Str(el.text) }, nome, "formula", attr)
end

-- <br /> das células de tabela (HTML) vira quebra de linha no DOCX
function RawInline(el)
  if quarto.doc.is_format("docx") and el.format == "html"
     and el.text:match("^<br%s*/?>$") then
    return pandoc.LineBreak()
  end
end

-- sem espaço em volta dessas quebras de linha (o "<br />" tem espaços ao lado)
function Inlines(ils)
  if not quarto.doc.is_format("docx") then return nil end
  local saida = pandoc.Inlines({})
  for i, il in ipairs(ils) do
    local quebra = function(x)
      return x and (x.t == "LineBreak"
        or (x.t == "RawInline" and x.format == "html" and x.text:match("^<br%s*/?>$")))
    end
    if not (il.t == "Space" and (quebra(ils[i - 1]) or quebra(ils[i + 1]))) then
      saida:insert(il)
    end
  end
  return saida
end
