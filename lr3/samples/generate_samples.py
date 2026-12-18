import json
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
W, H = 640, 480
rng = np.random.default_rng(20260303)


def save_gray(arr, name):
    img = Image.fromarray(np.clip(np.rint(arr), 0, 255).astype(np.uint8), "L")
    img.save(os.path.join(BASE, name), optimize=True)


def save_rgb(arr, name, quality=None):
    img = Image.fromarray(np.clip(np.rint(arr), 0, 255).astype(np.uint8), "RGB")
    if name.lower().endswith(".jpg"):
        img.save(os.path.join(BASE, name), quality=quality or 92, subsampling=0)
    else:
        img.save(os.path.join(BASE, name), optimize=True)


def color_scene():
    s = 2
    w2, h2 = W * s, H * s
    yy, xx = np.mgrid[0:h2, 0:w2].astype(np.float32)
    sky_t = np.clip(yy / (300.0 * s), 0, 1)[..., None]
    top = np.array([70, 122, 200], np.float32)
    hor = np.array([246, 196, 150], np.float32)
    rgb = top * (1 - sky_t) + hor * sky_t
    lake_t = np.clip((yy - 300.0 * s) / (180.0 * s), 0, 1)[..., None]
    lake_top = np.array([92, 158, 205], np.float32)
    lake_bot = np.array([24, 70, 128], np.float32)
    lake = lake_top * (1 - lake_t) + lake_bot * lake_t
    ripple = (6.0 * np.sin((yy / s) * 0.9 + (xx / s) * 0.04) + 3.0 * np.sin((yy / s) * 2.3)).astype(np.float32)
    lake = lake + ripple[..., None]
    rgb = np.where((yy >= 300 * s)[..., None], lake, rgb)
    img = Image.fromarray(np.clip(np.rint(rgb), 0, 255).astype(np.uint8), "RGB")
    d = ImageDraw.Draw(img)

    def rect(x0, y0, x1, y1, fill):
        d.rectangle([x0 * s, y0 * s, x1 * s, y1 * s], fill=fill)

    def poly(points, fill):
        d.polygon([(x * s, y * s) for x, y in points], fill=fill)

    def ellipse(x0, y0, x1, y1, fill):
        d.ellipse([x0 * s, y0 * s, x1 * s, y1 * s], fill=fill)

    ellipse(418, 42, 530, 154, (255, 224, 96))
    ellipse(438, 62, 510, 134, (255, 240, 150))
    ellipse(70, 70, 210, 104, (238, 238, 248))
    ellipse(110, 56, 190, 92, (244, 244, 252))
    ellipse(250, 96, 350, 122, (238, 236, 246))
    poly([(0, 300), (0, 250), (90, 170), (200, 300)], (86, 110, 158))
    poly([(40, 204), (90, 170), (140, 208), (120, 230), (90, 205), (70, 228)], (238, 242, 250))
    poly([(130, 300), (140, 268), (265, 160), (400, 300)], (74, 102, 150))
    poly([(226, 192), (265, 160), (306, 194), (286, 212), (262, 192), (246, 214)], (235, 240, 250))
    poly([(330, 300), (420, 205), (520, 300)], (64, 92, 140))
    poly([(560, 300), (620, 232), (660, 300)], (70, 98, 146))
    poly([(0, 480), (0, 392), (70, 358), (150, 372), (230, 412), (290, 480)], (52, 128, 74))
    rect(122, 302, 236, 374, (198, 66, 54))
    rect(202, 264, 218, 300, (110, 58, 48))
    poly([(108, 302), (179, 252), (250, 302)], (124, 48, 38))
    rect(140, 318, 162, 342, (252, 222, 128))
    rect(188, 330, 212, 374, (92, 54, 36))
    poly([(300, 480), (350, 480), (300, 392), (262, 392)], (196, 176, 128))
    img = img.resize((W, H), Image.LANCZOS)
    arr = np.asarray(img, np.float32) + rng.normal(0, 1.4, (H, W, 3)).astype(np.float32)
    return np.clip(arr, 0, 255)


def shapes_scene():
    x = np.linspace(0, 1, W, dtype=np.float32)[None, :]
    y = np.linspace(0, 1, H, dtype=np.float32)[:, None]
    bg = 52 + 42 * x + 10 * y
    img = Image.fromarray(np.rint(bg).astype(np.uint8), "L")
    d = ImageDraw.Draw(img)
    d.rectangle([40, 50, 200, 170], fill=225)
    d.rectangle([85, 85, 155, 135], fill=55)
    d.rectangle([250, 55, 380, 165], fill=25)
    d.rectangle([300, 55, 322, 165], fill=190)
    d.ellipse([430, 45, 570, 185], fill=205)
    d.ellipse([470, 85, 530, 145], fill=70)
    for r in range(4):
        for c in range(5):
            x0 = 40 + c * 26
            y0 = 230 + r * 25
            d.rectangle([x0, y0, x0 + 25, y0 + 24], fill=215 if (r + c) % 2 == 0 else 75)
    d.ellipse([240, 235, 360, 355], fill=30)
    d.rectangle([282, 277, 318, 313], fill=220)
    d.polygon([(420, 360), (480, 240), (540, 360)], fill=185)
    d.polygon([(480, 240), (540, 360), (480, 360)], fill=110)
    d.polygon([(430, 432), (462, 440), (612, 278), (580, 270)], fill=240)
    d.rectangle([230, 395, 410, 425], fill=170)
    d.rectangle([238, 403, 402, 417], fill=45)
    return np.asarray(img, np.float32)


def points_scene():
    xs = np.arange(W, dtype=np.float32)[None, :]
    ys = np.arange(H, dtype=np.float32)[:, None]
    bg = 62 + 40 * xs / (W - 1) + 7 * np.sin(ys / 37.0) + 4 * np.cos(xs / 53.0)
    dots = []
    values = [255] * 10 + [215] * 10 + [175] * 10
    idx = 0
    for row in range(5):
        for col in range(6):
            cx = 70 + col * 100 + int(rng.integers(-18, 19))
            cy = 75 + row * 82 + int(rng.integers(-16, 17))
            dots.append({"x": int(cx), "y": int(cy), "value": int(values[idx])})
            idx += 1
    arr = bg.copy()
    for dt in dots:
        arr[dt["y"], dt["x"]] = dt["value"]
    clean = np.clip(arr, 0, 255)
    noisy = np.clip(arr + rng.normal(0, 8.0, (H, W)), 0, 255)
    return clean, noisy, dots


def lines_scene():
    xs = np.arange(W, dtype=np.float32)[None, :]
    ys = np.arange(H, dtype=np.float32)[:, None]
    arr = 58 + 28 * xs / (W - 1) + 10 * ys / (H - 1)

    def hline(y, x0, x1, width, val):
        for k in range(width):
            arr[y + k, x0:x1 + 1] = val

    def vline(x, y0, y1, width, val):
        for k in range(width):
            arr[y0:y1 + 1, x + k] = val

    def diag_down(x0, y0, length, width, val):
        for t in range(length):
            for k in range(width):
                arr[y0 + t, x0 + t + k] = val

    def diag_up(x0, y0, length, width, val):
        for t in range(length):
            for k in range(width):
                arr[y0 - t, x0 + t + k] = val

    hline(68, 30, 280, 1, 225)
    hline(104, 60, 240, 1, 200)
    hline(140, 30, 280, 1, 225)
    hline(178, 80, 300, 1, 210)
    vline(360, 36, 216, 1, 225)
    vline(420, 56, 212, 1, 200)
    vline(490, 36, 216, 1, 225)
    vline(560, 66, 202, 1, 210)
    diag_down(40, 270, 120, 1, 225)
    diag_down(150, 270, 148, 1, 200)
    diag_down(82, 282, 140, 1, 210)
    diag_up(346, 440, 150, 1, 225)
    diag_up(440, 450, 150, 1, 200)
    diag_up(520, 450, 100, 1, 210)
    clean = np.clip(arr, 0, 255)
    noisy = np.clip(arr + rng.normal(0, 7.0, (H, W)), 0, 255)
    return clean, noisy


def main():
    scene = color_scene()
    save_rgb(scene, "04_color_scene.jpg", quality=92)
    low_color = 128.0 + (scene - 128.0) * 0.30 + 5.0
    save_rgb(low_color, "02_low_contrast_color.png")
    gray = 0.299 * scene[..., 0] + 0.587 * scene[..., 1] + 0.114 * scene[..., 2]
    gmean = float(gray.mean())
    low_gray = 106.0 + (gray - gmean) * 0.30
    save_gray(low_gray, "01_low_contrast_gray.png")
    shapes = shapes_scene()
    save_gray(shapes, "14_edges_shapes.png")
    save_gray(shapes + rng.normal(0, 14.0, (H, W)), "15_edges_noisy.png")
    blurred = np.asarray(
        Image.fromarray(np.rint(shapes).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(radius=2.2)),
        np.float32,
    )
    save_gray(blurred, "16_edges_blurred.png")
    save_gray(shapes * 0.30 + 6.0, "03_dark_gray.png")
    p_clean, p_noisy, dots = points_scene()
    save_gray(p_clean, "10_points_clean.png")
    save_gray(p_noisy, "11_points_noisy.png")
    l_clean, l_noisy = lines_scene()
    save_gray(l_clean, "12_lines_clean.png")
    save_gray(l_noisy, "13_lines_noisy.png")
    meta = {
        "width": W,
        "height": H,
        "dots": dots,
        "dotCount": len(dots),
        "lines": {"horizontal": 4, "vertical": 4, "d45": 3, "d135": 3, "total": 14},
    }
    os.makedirs(os.path.join(ROOT, "test"), exist_ok=True)
    with open(os.path.join(ROOT, "test", "sample-meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    names = sorted(n for n in os.listdir(BASE) if n.lower().endswith((".png", ".jpg")))
    for n in names:
        print(n, os.path.getsize(os.path.join(BASE, n)))


if __name__ == "__main__":
    main()
