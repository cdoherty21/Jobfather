"""Regenerates the app icons in public/ from design/jobfather-logo.webp.

Usage: python3 scripts/make-icons.py   (needs Pillow: pip install pillow)
iOS ignores transparency on home-screen icons and rounds the corners itself, so every
icon is a full square on the brand cream background with no transparency.
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "design" / "jobfather-logo.webp"
CREAM = (251, 247, 238)

logo = Image.open(SRC).convert("RGB")
w, h = logo.size
# The fedora character without the wordmark reads best at small sizes.
mark = logo.crop((int(w * 0.17), int(h * 0.04), int(w * 0.83), int(h * 0.70)))

def square(size, scale):
    """Mark centered on a cream square; scale is the share of the canvas the mark fills."""
    canvas = Image.new("RGB", (size, size), CREAM)
    inner = round(size * scale)
    canvas.paste(mark.resize((inner, inner), Image.LANCZOS), ((size - inner) // 2, (size - inner) // 2))
    return canvas

out = ROOT / "public"
square(180, 0.92).save(out / "apple-touch-icon.png", optimize=True)
square(192, 0.92).save(out / "icon-192.png", optimize=True)
square(192, 0.92).save(out / "icon.png", optimize=True)
square(512, 0.92).save(out / "icon-512.png", optimize=True)
# Maskable icons may be cropped to a circle by Android; keep the mark inside the 80% safe zone.
square(512, 0.72).save(out / "icon-maskable-512.png", optimize=True)
square(48, 0.92).save(out / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
print("Icons written to", out)
