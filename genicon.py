import math, os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), "public")
os.makedirs(OUT, exist_ok=True)

def rounded_bg(size, color):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = int(size * 0.22)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=color)
    return img

def draw_burger(size):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    s = size / 512.0
    cx = 256 * s
    tan = (240, 179, 91, 255)
    bun_dark = (214, 145, 60, 255)
    patty = (93, 64, 55, 255)
    lettuce = (102, 187, 106, 255)
    cheese = (255, 213, 79, 255)

    # top bun dome
    rx, ry = 168 * s, 104 * s
    top = 150 * s
    d.pieslice([cx - rx, top, cx + rx, top + 2 * ry], 180, 360, fill=tan)
    # sesame seeds
    for ang in [-50, -20, 10, 40]:
        a = math.radians(ang)
        px = cx + math.cos(a) * rx * 0.55
        py = top + ry - math.sin(a) * ry * 0.55
        d.ellipse([px - 5 * s, py - 3 * s, px + 5 * s, py + 3 * s], fill=(255, 245, 220, 255))
    # cheese
    d.polygon([
        (cx - 150 * s, 250 * s), (cx + 150 * s, 250 * s),
        (cx + 110 * s, 290 * s), (cx - 110 * s, 290 * s),
    ], fill=cheese)
    # lettuce (wavy)
    d.ellipse([cx - 150 * s, 240 * s, cx + 150 * s, 286 * s], fill=lettuce)
    # patty
    d.rounded_rectangle([cx - 150 * s, 282 * s, cx + 150 * s, 332 * s], radius=18 * s, fill=patty)
    # bottom bun
    d.rounded_rectangle([cx - 158 * s, 328 * s, cx + 158 * s, 374 * s], radius=26 * s, fill=bun_dark)
    return img

for size in (192, 512):
    bg = rounded_bg(size, (46, 125, 50, 255))
    burger = draw_burger(size)
    bg.alpha_composite(burger)
    bg.save(os.path.join(OUT, f"icon-{size}.png"))
    print("wrote", f"icon-{size}.png")

# favicon (32px)
bg = rounded_bg(32, (46, 125, 50, 255))
bg.alpha_composite(draw_burger(32))
bg.save(os.path.join(OUT, "favicon.png"))
print("wrote favicon.png")
