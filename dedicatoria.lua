-- =========================================================
-- Filtro: dedicatoria.lua
--
-- A dedicatória (chapters/dedicatoria.qmd) vem depois do Prefácio no
-- site. Seu título "Dedicatória" nomeia a página no menu do site e
-- no menu do Kindle (EPUB); na página ele fica oculto (styles.css).
--   PDF:  a dedicatória vem de before-body.tex; o título sairia como
--         um capítulo vazio, então é retirado.
--   EPUB e DOCX: a dedicatória é movida para antes do Prefácio. No
--         DOCX o título é retirado, e a página nova é marcada por
--         kdp-docx-sumario.py.
-- =========================================================

local function eh_titulo(b)
  return b.t == "Header" and b.classes:includes("dedicatoria-titulo")
end

local function tem_dedicatoria(b)
  if b.t ~= "Div" then return false end
  if b.classes:includes("dedicatoria") then return true end
  local achou = false
  pandoc.walk_block(b, {
    Div = function(d)
      if d.classes:includes("dedicatoria") then achou = true end
    end
  })
  return achou
end

local function move_para_o_inicio(blocos)
  local ini, fim
  for i, b in ipairs(blocos) do
    if eh_titulo(b) then ini = i end
    if tem_dedicatoria(b) then
      fim = i
      ini = ini or i
      break
    end
  end
  if not fim then return blocos end
  local trecho = {}
  for _ = ini, fim do table.insert(trecho, table.remove(blocos, ini)) end
  for i, b in ipairs(blocos) do
    if b.t == "Header" and b.level == 1 then
      for k = #trecho, 1, -1 do table.insert(blocos, i, trecho[k]) end
      return blocos
    end
  end
  for k = #trecho, 1, -1 do table.insert(blocos, ini, trecho[k]) end
  return blocos
end

function Pandoc(doc)
  local latex = quarto.doc.is_format("latex")
  local docx = quarto.doc.is_format("docx")
  local epub = quarto.doc.is_format("epub")
  if not (latex or docx or epub) then return nil end
  if epub or docx then
    doc.blocks = move_para_o_inicio(doc.blocks)
  end
  if latex or docx then
    doc.blocks = doc.blocks:filter(function(b) return not eh_titulo(b) end)
  end
  return doc
end
