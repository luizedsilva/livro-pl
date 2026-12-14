#!/usr/bin/env python3
"""Pós-renderização do perfil kdp: preenche o sumário do DOCX.

O Pandoc grava no DOCX um campo de sumário vazio, que só o Word preenche
ao abrir o arquivo. O KDP não faz isso e acusa "Índice ausente". Este script
monta o sumário como o próprio Word o gravaria:

  * cada título de capítulo (Heading 1) recebe um marcador _Toc...;
  * o campo TOC passa a conter um parágrafo "TOC 1" por capítulo, com um
    link para o marcador;
  * o estilo "toc 1" é acrescentado a styles.xml.

Também formata a dedicatória (estilo "Dedicatória", vindo de chapters/dedicatoria.qmd):
alinhada à direita, começando em página nova e mais abaixo na página.

O Quarto roda o script depois de cada renderização com --profile kdp; ele
só age sobre arquivos .docx.
"""
import html
import os
import re
import shutil
import sys
import tempfile
import zipfile

ESTILO_TOC1 = (
    '<w:style w:type="paragraph" w:styleId="TOC1">'
    '<w:name w:val="toc 1" /><w:basedOn w:val="Normal" /><w:next w:val="Normal" />'
    '<w:uiPriority w:val="39" /><w:unhideWhenUsed />'
    '<w:pPr><w:spacing w:after="100" /></w:pPr></w:style>')

CAMPO_VAZIO = re.compile(
    r'<w:p><w:r><w:fldChar w:fldCharType="begin"[^>]*/>'
    r'<w:instrText[^>]*>(TOC [^<]*)</w:instrText>'
    r'<w:fldChar w:fldCharType="separate" /><w:fldChar w:fldCharType="end" /></w:r></w:p>')

TITULO = re.compile(r'(<w:p><w:pPr><w:pStyle w:val="Heading1" />.*?</w:pPr>)(.*?)(</w:p>)', re.S)


def texto(trecho):
    return html.unescape("".join(re.findall(r"<w:t[^>]*>([^<]*)</w:t>", trecho)))


def processa_documento(xml):
    campo = CAMPO_VAZIO.search(xml)
    if not campo:
        return xml, 0
    instr = campo.group(1)

    # 1. marcadores _Toc nos títulos de capítulo
    proximo_id = max(int(i) for i in re.findall(r'w:id="(\d+)"', xml)) + 1
    capitulos = []

    def marca(m):
        nonlocal proximo_id
        nome = f"_Toc{100000000 + len(capitulos)}"
        capitulos.append((nome, texto(m.group(2))))
        bid = proximo_id
        proximo_id += 1
        return (f'{m.group(1)}<w:bookmarkStart w:id="{bid}" w:name="{nome}" />'
                f'{m.group(2)}<w:bookmarkEnd w:id="{bid}" />{m.group(3)}')

    antes, depois = xml[:campo.end()], xml[campo.end():]
    depois = TITULO.sub(marca, depois)

    # 2. o campo TOC com uma entrada por capítulo
    def link(nome, titulo):
        return (f'<w:hyperlink w:anchor="{nome}" w:history="1">'
                f'<w:r><w:rPr><w:rStyle w:val="Hyperlink" /></w:rPr>'
                f'<w:t xml:space="preserve">{html.escape(titulo, quote=False)}</w:t></w:r>'
                f'</w:hyperlink>')

    paragrafos = []
    for i, (nome, titulo) in enumerate(capitulos):
        inicio = ""
        if i == 0:
            inicio = ('<w:r><w:fldChar w:fldCharType="begin" /></w:r>'
                      f'<w:r><w:instrText xml:space="preserve">{instr}</w:instrText></w:r>'
                      '<w:r><w:fldChar w:fldCharType="separate" /></w:r>')
        # o campo fecha na última linha: um parágrafo vazio só para fechá-lo
        # podia sobrar sozinho numa página
        fim = '<w:r><w:fldChar w:fldCharType="end" /></w:r>' if i == len(capitulos) - 1 else ""
        paragrafos.append(f'<w:p><w:pPr><w:pStyle w:val="TOC1" /></w:pPr>'
                          f'{inicio}{link(nome, titulo)}{fim}</w:p>')

    antes = antes[:campo.start()] + "".join(paragrafos)
    return antes + depois, len(capitulos)


def ajusta_dedicatoria(xml, estilos):
    # alinhamento à direita e recuo à esquerda no estilo
    estilos = re.sub(
        r'(<w:style w:type="paragraph" w:customStyle="1" w:styleId="Dedicatória">.*?)(</w:style>)',
        lambda m: m.group(1).replace("<w:pPr>", "").replace("</w:pPr>", "")
        + '<w:pPr><w:jc w:val="right" /><w:ind w:left="2400" /><w:spacing w:after="240" /></w:pPr>'
        + m.group(2),
        estilos, count=1, flags=re.S)
    # o primeiro parágrafo começa em página nova, mais abaixo
    xml = xml.replace(
        '<w:pPr><w:pStyle w:val="Dedicatória" /></w:pPr>',
        '<w:pPr><w:pStyle w:val="Dedicatória" /><w:pageBreakBefore />'
        '<w:spacing w:before="2800" /></w:pPr>', 1)
    return xml, estilos


def centraliza_formulas(xml):
    # imagens das fórmulas em destaque (kdp-math.lua, título "formula")
    def centra(m):
        p = m.group(0)
        if 'title="formula"' not in p or "<w:jc " in p.split("</w:pPr>")[0]:
            return p
        if p.startswith("<w:p><w:pPr>"):
            # o jc vem depois de pStyle, numPr etc. (ordem exigida pelo Word)
            fim = "<w:rPr>" if "<w:rPr>" in p.split("</w:pPr>")[0] else "</w:pPr>"
            return p.replace(fim, '<w:jc w:val="center" />' + fim, 1)
        return p.replace("<w:p>", '<w:p><w:pPr><w:jc w:val="center" /></w:pPr>', 1)
    return re.sub(r"<w:p>.*?</w:p>", centra, xml, flags=re.S)


def processa(caminho):
    with zipfile.ZipFile(caminho) as z:
        xml = z.read("word/document.xml").decode("utf-8")
        estilos = z.read("word/styles.xml").decode("utf-8")
    xml, n = processa_documento(xml)
    if not n:
        print(f"{caminho}: campo de sumário vazio não encontrado; nada a fazer")
        return
    xml, estilos = ajusta_dedicatoria(xml, estilos)
    xml = centraliza_formulas(xml)
    if 'w:styleId="TOC1"' not in estilos:
        estilos = estilos.replace("</w:styles>", ESTILO_TOC1 + "</w:styles>")

    fd, tmp = tempfile.mkstemp(suffix=".docx", dir=os.path.dirname(caminho) or ".")
    os.close(fd)
    with zipfile.ZipFile(caminho) as orig, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as novo:
        for item in orig.infolist():
            dados = orig.read(item.filename)
            if item.filename == "word/document.xml":
                dados = xml.encode("utf-8")
            elif item.filename == "word/styles.xml":
                dados = estilos.encode("utf-8")
            novo.writestr(item, dados)
    shutil.move(tmp, caminho)
    print(f"{caminho}: sumário com {n} capítulos")


def main():
    arquivos = sys.argv[1:] or os.environ.get("QUARTO_PROJECT_OUTPUT_FILES", "").split("\n")
    for arq in arquivos:
        if arq.endswith(".docx") and os.path.exists(arq):
            processa(arq)


if __name__ == "__main__":
    main()
