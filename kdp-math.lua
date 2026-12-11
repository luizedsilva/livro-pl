-- =========================================================
-- Filtro: kdp-math.lua (usado só no perfil kdp, formato EPUB)
--
-- O conversor do Kindle não aceita bem MathML. No EPUB do KDP:
--   * fórmulas inline viram texto (html-math-method: plain);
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

function Math(el)
  if not quarto.doc.is_format("epub") or el.mathtype ~= "DisplayMath" then
    return nil
  end
  local nome = renderiza(el.text)
  return pandoc.Image({ pandoc.Str(el.text) }, nome, "", pandoc.Attr("", { "formula" }))
end
