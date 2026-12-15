"""Draws Cooldown's app icons: concentric cool rings around a warm centre, on the app's ink colour.

Run from the cooldown-app folder:  python3 scripts/make_icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

INK = (14, 26, 36, 255)
COOL = (60, 207, 224, 255)
COOL_SOFT = (60, 207, 224, 140)
HOT = (255, 122, 80, 255)
OUT = Path(__file__).resolve().parent.parent / "icons"


def draw(size: int, safe: float) -> Image.Image:
    """safe: share of the icon the logo may fill (maskable icons need a wide margin)."""
    k = 4  # draw large, then shrink, for smooth edges
    s = size * k
    img = Image.new("RGBA", (s, s), INK)
    d = ImageDraw.Draw(img)
    c = s / 2
    r_outer = s * safe / 2
    w_outer = r_outer * 0.2
    r_mid = r_outer * 0.6
    w_mid = r_outer * 0.12
    r_dot = r_outer * 0.22

    def ring(r: float, w: float, fill) -> None:
        d.ellipse((c - r, c - r, c + r, c + r), outline=fill, width=int(w))

    ring(r_outer, w_outer, COOL)
    ring(r_mid, w_mid, COOL_SOFT)
    d.ellipse((c - r_dot, c - r_dot, c + r_dot, c + r_dot), fill=HOT)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    draw(192, 0.78).save(OUT / "icon-192.png")
    draw(512, 0.78).save(OUT / "icon-512.png")
    draw(512, 0.56).save(OUT / "icon-maskable-512.png")
    print("Wrote", ", ".join(p.name for p in sorted(OUT.glob("*.png"))))


if __name__ == "__main__":
    main()
