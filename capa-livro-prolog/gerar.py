#!/usr/bin/env python3
"""Gera a capa: capa.html (fontes embutidas), PDF de impressão e PNGs.

Uso:  python3 gerar.py
"""
import base64, pathlib, subprocess, html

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
