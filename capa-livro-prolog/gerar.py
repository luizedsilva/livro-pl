#!/usr/bin/env python3
"""Gera a capa: capa.html (fontes embutidas), PDF de impressão e PNGs.

Uso:  python3 gerar.py                 # capa para gráfica (160 x 230 mm)
      python3 gerar.py kdp [páginas]   # capa para o Amazon KDP (6,69" x 9,61")
      python3 gerar.py kdp largura=14.213
                                       # capa com a largura total (pol) que o
                                       # KDP informa no pré-visualizador

Na versão KDP o número de páginas é lido de ../_kdp/impresso/*.pdf
(gerado com: quarto render --profile kdp --to pdf) se não for informado.
A lombada é calculada para papel branco com miolo preto e branco; se o KDP
pedir outra largura (outro papel, por exemplo), informe largura=...
"""
import base64, pathlib, subprocess, html, sys, tempfile, re

AQUI = pathlib.Path(__file__).resolve().parent
OUT = AQUI / "exportacao"
OUT.mkdir(exist_ok=True)

# ---------------- Fontes embutidas ----------------
FONTES = [
    ("EB Garamond", "normal", "/usr/share/fonts/woff/ebgaramond/EBGaramond12-Regular.woff", "woff"),
    ("EB Garamond", "italic", "/usr/share/fonts/woff/ebgaramond/EBGaramond12-Italic.woff", "woff"),
    ("EB Garamond SC", "normal", "/usr/share/fonts/woff/ebgaramond/EBGaramondSC12-Regular.woff", "woff"),
    ("DejaVu Sans Mono", "normal", "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", "truetype"),
]
css = []
for fam, estilo, arq, fmt in FONTES:
    b64 = base64.b64encode(pathlib.Path(arq).read_bytes()).decode()
    mime = "font/woff" if fmt == "woff" else "font/ttf"
    css.append(f'@font-face{{font-family:"{fam}";font-style:{estilo};font-weight:400;'
               f'src:url(data:{mime};base64,{b64}) format("{fmt}");}}')

# ---------------- Árvore de resolução ----------------
FS = 2.9            # tamanho da fonte mono (mm)
CW = FS * 0.602     # largura de um caractere DejaVu Sans Mono
H = 5.8             # altura da caixa do nó

nos = {  # id: (x, y, texto, tipo)
    "r":  (80, 38, "?- ancestral(davi, Q).", "raiz"),
    "a":  (38, 60, "pai(davi, Q)", "meta"),
    "b":  (108, 60, "pai(davi, Z), ancestral(Z, Q)", "meta"),
    "a1": (38, 82, "Q = joão", "resp"),
    "b1": (108, 82, "ancestral(joão, Q)", "meta"),
    "c":  (88, 104, "pai(joão, Q)", "meta"),
    "d":  (132, 104, "⋯", "fim"),
    "c1": (88, 126, "Q = pedro", "resp"),
}
arestas = [("r", "a", "(1)"), ("r", "b", "(2)"), ("a", "a1", ""), ("b", "b1", "Z = joão"),
           ("b1", "c", "(1)"), ("b1", "d", "(2)"), ("c", "c1", "")]

svg = []
for p, f, rot in arestas:
    x1, y1 = nos[p][:2]; x2, y2 = nos[f][:2]
    y1 += H / 2; y2 -= H / 2
    svg.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="#8a9bb0" stroke-width=".3"/>')
    if rot:
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2
        lado = -1 if x2 < x1 else 1
        anc = "end" if lado < 0 else "start"
        if x2 == x1:
            anc, lado = "start", 1
        svg.append(f'<text x="{mx + lado * 3.6}" y="{my}" text-anchor="{anc}" '
                   f'font-family="EB Garamond" font-style="italic" font-size="3.6" fill="#b8924a">{html.escape(rot)}</text>')
for x, y, t, tipo in nos.values():
    w = len(t) * CW + 4.4
    borda = "#b8924a" if tipo == "resp" else "#3e546d"
    fundo = "#1d2b3d" if tipo == "fim" else "#26384d"
    if tipo != "fim":
        svg.append(f'<rect x="{x - w / 2:.2f}" y="{y - H / 2}" width="{w:.2f}" height="{H}" rx="1.2" '
                   f'fill="{fundo}" stroke="{borda}" stroke-width=".3"/>')
    cor = "#b8924a" if tipo == "resp" else "#f3eee3"
    txt = html.escape(t)
    if tipo == "raiz":
        txt = '<tspan fill="#b8924a">?-</tspan>' + html.escape(t[2:])
    svg.append(f'<text x="{x}" y="{y + FS * 0.36:.2f}" text-anchor="middle" font-family="DejaVu Sans Mono" '
               f'font-size="{FS}" fill="{cor}" xml:space="preserve">{txt}</text>')

modelo = (AQUI / "capa-modelo.html").read_text()
pagina = (modelo.replace("/*FONTES*/", "\n".join(css))
                .replace("<!--ARVORE-->", "\n        ".join(svg))
                .replace("@page { size: calc(2 * 160mm + 11mm + 6mm) 236mm;", "@page { size: 337mm 236mm;"))

# ---------------- Capa para o Amazon KDP ----------------
if len(sys.argv) > 1 and sys.argv[1] == "kdp":
    largura_kdp = None
    args = sys.argv[2:]
    for a in list(args):
        if a.startswith("largura="):
            largura_kdp = float(a.split("=", 1)[1])
            args.remove(a)
    if args:
        paginas = int(args[0])
    else:
        miolo = sorted((AQUI.parent / "_kdp" / "impresso").glob("*.pdf"))
        if not miolo:
            sys.exit("Gere antes o miolo: quarto render --profile kdp --to pdf")
        info = subprocess.run(["pdfinfo", str(miolo[0])], capture_output=True, text=True).stdout
        paginas = int(re.search(r"Pages:\s+(\d+)", info).group(1))
    POL = 25.4
    larg_mm, alt_mm = 6.69 * POL, 9.61 * POL     # tamanho do livro no KDP
    sangria_mm = 0.125 * POL
    lombada_mm = paginas * 0.002252 * POL        # papel branco, miolo preto e branco
    if largura_kdp:                              # largura total dada pelo KDP
        lombada_mm = (largura_kdp - 2 * 6.69 - 2 * 0.125) * POL
    # O desenho foi feito para 160 mm de largura: amplia tudo na mesma escala.
    k = larg_mm / 160
    total_w = 2 * larg_mm + lombada_mm + 2 * sangria_mm
    total_h = alt_mm + 2 * sangria_mm
    extra = f"""
:root {{ --altura: {alt_mm / k:.3f}mm; --lombada: {lombada_mm / k:.3f}mm; --sangria: {sangria_mm / k:.3f}mm; }}
@page {{ size: {total_w:.3f}mm {total_h:.3f}mm; margin: 0; }}
.capa {{ transform: scale({k:.6f}); transform-origin: 0 0; }}
/* o KDP imprime o código de barras do ISBN no canto inferior direito do verso */
.verso .isbn {{ display: none; }}
"""
    pagina_kdp = re.sub(r"@page \{ size: [^;]*;", "@page {", pagina).replace("</style>", extra + "</style>")
    with tempfile.TemporaryDirectory() as tmp:
        arq = pathlib.Path(tmp) / "capa-kdp.html"
        arq.write_text(pagina_kdp)
        pdf = OUT / "kdp-capa-completa.pdf"
        subprocess.run(["google-chrome", "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
                        f"--print-to-pdf={pdf}", arq.as_uri()], check=True, capture_output=True)
    # O Chrome arredonda o tamanho da página a 1/96"; o KDP confere a medida
    # exata, então a página é reescalada para o tamanho calculado.
    from pypdf import PdfReader, PdfWriter
    leitor = PdfReader(pdf)
    escritor = PdfWriter()
    for pg in leitor.pages:
        pg.scale_to(total_w / POL * 72, total_h / POL * 72)
        escritor.add_page(pg)
    with open(pdf, "wb") as f:
        escritor.write(f)
    print(f"{paginas} páginas, lombada {lombada_mm:.2f} mm; "
          f"capa {total_w / POL:.3f} x {total_h / POL:.3f} pol -> {pdf.name}")
    sys.exit()

(AQUI / "capa.html").write_text(pagina)

# ---------------- PDF de impressão (capa completa, com sangria) ----------------
pdf = OUT / "capa-completa-impressao.pdf"
subprocess.run(["google-chrome", "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
                f"--print-to-pdf={pdf}", (AQUI / "capa.html").as_uri()],
               check=True, capture_output=True)

# ---------------- PNGs ----------------
DPI = 300
mm = lambda v: round(v / 25.4 * DPI)
# capa completa 300 dpi
subprocess.run(["pdftoppm", "-png", "-r", str(DPI), "-singlefile", str(pdf),
                str(OUT / "capa-completa-300dpi")], check=True)
# frente sem sangria (para e-book e divulgação): x de 174 a 334 mm, y de 3 a 233 mm
subprocess.run(["pdftoppm", "-png", "-r", str(DPI), "-singlefile",
                "-x", str(mm(174)), "-y", str(mm(3)), "-W", str(mm(160)), "-H", str(mm(230)),
                str(pdf), str(OUT / "frente-300dpi")], check=True)
subprocess.run(["magick", str(OUT / "frente-300dpi.png"), "-resize", "1600x2300!",
                "-quality", "92", str(OUT / "ebook-capa-1600x2300.jpg")], check=True)
print("ok")
