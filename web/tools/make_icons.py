#!/usr/bin/env python3
"""生成 PWA 图标（仅构建图标时需要 Pillow，运行服务无需任何依赖）。"""
import math
import os
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'public'))
S = 1024


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # 圆角渐变底
    bg = Image.new('RGB', (S, S))
    px = bg.load()
    c1, c2 = (30, 20, 58), (12, 10, 22)
    for y in range(S):
        for x in range(S):
            t = (x / S * 0.45 + y / S * 0.55)
            px[x, y] = lerp(c1, c2, t)
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=220, fill=255)
    img.paste(bg, (0, 0), mask)

    # 发光光晕
    glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((230, 180, 820, 770), fill=(139, 92, 246, 85))
    glow = glow.filter(ImageFilter.GaussianBlur(90))
    img = Image.alpha_composite(img, glow)

    # 龙翼 / 火焰折线（紫 -> 金渐变）
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    wing = [(185, 720), (300, 400), (470, 510), (650, 235), (805, 300), (710, 520), (840, 610), (610, 740), (430, 650), (320, 800)]
    for i in range(len(wing) - 1):
        t = i / (len(wing) - 2)
        col = lerp((167, 139, 250), (245, 185, 66), t) + (255,)
        ld.line([wing[i], wing[i + 1]], fill=col, width=44, joint='curve')
    # 头部/眼睛亮点
    ld.ellipse((660, 290, 710, 340), fill=(255, 240, 200, 255))
    ld.polygon([(470, 510), (650, 235), (570, 470)], fill=(139, 92, 246, 120))
    layer = layer.filter(ImageFilter.GaussianBlur(0.6))
    img = Image.alpha_composite(img, layer)

    for size in (192, 512):
        out = img.resize((size, size), Image.Resampling.LANCZOS)
        out.save(os.path.join(OUT, f'icon-{size}.png'))
        print('generated', os.path.join(OUT, f'icon-{size}.png'))


if __name__ == '__main__':
    make()
