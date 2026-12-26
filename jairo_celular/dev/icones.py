"""Gera os icones do app (simbolo do infinito dourado). Uso: python dev/icones.py"""
from pathlib import Path
from PIL import Image, ImageDraw

S = 2048
CURVAS = [  # o mesmo traco do logo do painel (viewBox 32x16)
    ((16, 8), (13, 4.5), (10.5, 3), (8, 3)), ((8, 3), (5.24, 3), (3, 5.24), (3, 8)),
    ((3, 8), (3, 10.76), (5.24, 13), (8, 13)), ((8, 13), (10.5, 13), (13, 11.5), (16, 8)),
    ((16, 8), (19, 4.5), (21.5, 3), (24, 3)), ((24, 3), (26.76, 3), (29, 5.24), (29, 8)),
    ((29, 8), (29, 10.76), (26.76, 13), (24, 13)), ((24, 13), (21.5, 13), (19, 11.5), (16, 8)),
]
img = Image.new("RGB", (S, S), "#070708")
d = ImageDraw.Draw(img)
escala, raio = S * 0.62 / 28, S * 0.032
for a, b, c, e in CURVAS:
    for i in range(401):
        t = i / 400
        x, y = (
            (1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * b[k] + 3 * (1 - t) * t ** 2 * c[k] + t ** 3 * e[k]
            for k in (0, 1)
        )
        px, py = S / 2 + (x - 16) * escala, S / 2 + (y - 8) * escala
        m = min(1.0, max(0.0, (x - 3) / 26))
        cor = tuple(round(p + (q - p) * m) for p, q in zip((246, 226, 127), (178, 140, 40)))
        d.ellipse((px - raio, py - raio, px + raio, py + raio), fill=cor)
destino = Path(__file__).resolve().parent.parent / "public"
for lado in (192, 512):
    img.resize((lado, lado), Image.LANCZOS).save(destino / f"icone-{lado}.png", optimize=True)
