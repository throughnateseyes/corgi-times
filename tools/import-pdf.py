#!/usr/bin/env python3
"""Import a print PDF of one issue into a draft content file.

Usually started through `node tools/import-pdf.mjs`, which finds a Python that has PyMuPDF.

    python tools/import-pdf.py issue.pdf --edition sf --number 21 --date 2027-01-20

Writes, relative to the repo root:
  content/scans/<id>/p<n>.jpg           every page, rendered at print resolution
  content/scans/<id>/p<n>-photo<k>.jpg  every photo, at the resolution embedded in the PDF
  content/scans/<id>/import.json        everything the PDF told us: text spans, fonts, photos
  content/<id>.json                     draft issue for Claude to finish ("draft": true)

Nothing here invents content. Text blocks are copied from the PDF's own text layer.
"""
import argparse
import json
import os
import re
import sys
from collections import Counter

try:
    import pymupdf
except ImportError:  # older installs only have the fitz name
    try:
        import fitz as pymupdf
    except ImportError:
        sys.stderr.write("PyMuPDF is not installed. Run: node tools/import-pdf.mjs --setup\n")
        sys.exit(3)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTENT = os.path.join(ROOT, "content")

TARGET_DPI = 300      # what we aim for on every page
MAX_LONG_EDGE = 3400  # page images stop growing here...
MIN_DPI = 200         # ...but never drop below this (a PDF viewer at 200% on a normal screen shows 192)
PHOTO_MIN_DPI = 300   # photos: at least this (the largest view on the site, a story opened on a
                      # 1440 px wide screen at 2x, needs about 226 dpi of an A3 page)...
PHOTO_MAX_DPI = 600   # ...or the resolution embedded in the PDF if finer, up to this
PHOTO_MAX_EDGE = 4000
JPG_QUALITY = 92
# Boxes, crops and font sizes are measured on a page that is always 1414 units wide, whatever the
# image resolution. Earlier issues use the same space (their scans are 1414 px wide), so the
# site's hairlines and dot screens look the same, and blocks can be copied between issues.
LAYOUT_WIDTH = 1414

MASCOTS = {"sf": "Trudy", "london": "Archie"}


def page_dpi(page, native=None):
    """Render resolution for a whole page. Fixed rules, so the result is predictable."""
    long_pt = max(page.rect.width, page.rect.height)
    dpi = TARGET_DPI
    if long_pt / 72 * dpi > MAX_LONG_EDGE:
        dpi = MAX_LONG_EDGE * 72 / long_pt
    dpi = max(dpi, MIN_DPI)
    if native:  # a scanned page: render at the scan's own resolution, so its pixels pass through as they are
        dpi = min(native, PHOTO_MAX_DPI)
    return dpi


def render(page, dpi, clip=None):
    z = dpi / 72
    pix = page.get_pixmap(matrix=pymupdf.Matrix(z, z), clip=clip, alpha=False)
    pix.set_dpi(round(dpi), round(dpi))
    return pix


# ------------------------------------------------------------------ photos, with their clipping
NUM = r"-?[\d.]+(?:e-?\d+)?"


def mat(s):
    v = [float(x) for x in s.split()]
    return pymupdf.Matrix(*v) if len(v) == 6 else pymupdf.Matrix(1, 0, 0, 1, 0, 0)


def unit_rect(m):
    return pymupdf.Rect(0, 0, 1, 1) * m


def placed_images(page):
    """Every image painted on the page with the area that is actually visible (clips applied).

    PDF layout tools place a photo larger than its frame and clip it, so the image's own
    rectangle is not the photo you see. MuPDF's trace device reports the clip paths too."""
    mu = pymupdf.mupdf
    buf = mu.FzBuffer(4096)
    out = mu.FzOutput(buf)
    dev = mu.fz_new_trace_device(out)
    mu.fz_run_page(page.this, dev, mu.FzMatrix(), mu.FzCookie())
    mu.fz_close_device(dev)
    mu.fz_close_output(out)
    raw = mu.fz_buffer_extract(buf) if hasattr(mu, "fz_buffer_extract") else buf.fz_buffer_extract()
    xml = bytes(raw).decode("utf8", "replace")

    full = pymupdf.Rect(page.rect)
    stack = [full]
    in_mask = 0
    path_m = None
    pts = []
    found = []
    for line in xml.splitlines():
        t = line.strip()
        m = re.match(r"<(/?)([a-z_]+)", t)
        if not m:
            continue
        close, tag = m.group(1), m.group(2)
        attr = lambda k: (re.search(k + r'="([^"]*)"', t) or [None, None])[1]
        if tag in ("clip_path", "clip_stroke_path") and not close:
            path_m = mat(attr("transform") or "1 0 0 1 0 0")
            pts = []
            if t.endswith("/>"):
                stack.append(stack[-1])
                path_m = None
        elif tag in ("moveto", "lineto", "curveto") and path_m is not None:
            nums = [float(x) for x in re.findall(r'(?:x\d?|y\d?)="(' + NUM + ')"', t)]
            for i in range(0, len(nums) - 1, 2):
                pts.append(pymupdf.Point(nums[i], nums[i + 1]) * path_m)
        elif tag in ("clip_path", "clip_stroke_path") and close:
            r = pymupdf.Rect(pts[0], pts[0]) if pts else pymupdf.Rect(full)
            for p in pts:
                r |= p
            stack.append(r & stack[-1])
            path_m = None
        elif tag in ("clip_text", "clip_stroke_text") and not close:
            stack.append(stack[-1])  # text clips: keep the parent area (rare for photos)
        elif tag == "clip_image_mask":
            stack.append(unit_rect(mat(attr("transform"))) & stack[-1])
        elif tag == "clip_mask" and not close:
            b = attr("bbox")
            stack.append((pymupdf.Rect(*[float(x) for x in b.split()]) & stack[-1]) if b else stack[-1])
            in_mask += 1
        elif tag == "clip_mask" and close:
            in_mask -= 1
        elif tag == "pop_clip":
            if len(stack) > 1:
                stack.pop()
        elif tag == "fill_image" and not in_mask:
            w, h = int(attr("width") or 0), int(attr("height") or 0)
            tm = mat(attr("transform"))
            placed = unit_rect(tm)
            vis = placed & stack[-1] & full
            if w < 16 or h < 16 or vis.is_empty:
                continue
            # pixels per point along each axis of the placed image
            sx = w / max(1e-6, abs(tm.a) + abs(tm.c))
            sy = h / max(1e-6, abs(tm.b) + abs(tm.d))
            found.append({"pixels": [w, h], "placed": list(placed), "visible": list(vis),
                          "nativeDpi": round(min(sx, sy) * 72, 1)})
    return found


def is_scanned(page, images, spans):
    area = page.rect.width * page.rect.height
    big = [i for i in images if pymupdf.Rect(i["visible"]).get_area() > 0.8 * area]
    return bool(big) and len(spans) < 5, (max(i["nativeDpi"] for i in big) if big else None)


def original_scan(doc, page):
    """A scanned page that is exactly one upright JPEG or PNG filling the page: return its bytes."""
    info = [i for i in page.get_image_info(xrefs=True) if i["xref"]]
    if len(info) != 1 or page.rotation:
        return None
    i = info[0]
    t = i["transform"]
    if abs(t[1]) > 1e-3 or abs(t[2]) > 1e-3 or t[0] <= 0 or t[3] <= 0:
        return None
    if any(abs(a - b) > 1.5 for a, b in zip(i["bbox"], page.rect)):
        return None
    x = doc.extract_image(i["xref"])
    if not x or x.get("ext") not in ("jpeg", "jpg", "png") or x.get("smask"):
        return None
    if x.get("colorspace") not in (1, 3):  # grey or RGB; CMYK scans get rendered instead
        return None
    return {"ext": "jpg" if x["ext"] in ("jpeg", "jpg") else "png", "image": x["image"]}


# ------------------------------------------------------------------ text layer
ROLE_FONTS = [
    (r"gothic|oswald|bebas|anton|condensed|compressed|impact|antonio|fjalla", "poster"),
    (r"fraktur|unifraktur|gotisch|old ?english|pirata|blackletter", "blackletter"),
    (r"script|yellowtail|brush|damion|pacifico|kaushan|courgette|sriracha", "script"),
    (r"limelight|abril|fatface|rammetto|ultra", "display"),
    (r"federo|syne|tenor|josefin", "spur"),
    (r"montserrat|archivo|lexend|unbounded", "wide"),
    (r"serif|times|georgia|garamond|minion|caslon|literata|lora|baskerville|cheltenham|merriweather", "serif"),
    (r"sans|helvetica|arial|figtree|inter|open|work|grotesk|futura|avenir|geist|roboto", "sans"),
]


def font_role(name, flags):
    n = re.sub(r"^[A-Z]{6}\+", "", name or "").lower()
    bold = bool(flags & 16) or bool(re.search(r"bold|black|heavy", n))
    italic = bool(flags & 2) or "italic" in n or "oblique" in n
    role = None
    for pat, r in ROLE_FONTS:
        if re.search(pat, n):
            role = r
            break
    if role is None:
        role = "serif" if flags & 4 else "sans"
    if role == "serif" and bold:
        role = "serif-bold"
    if role == "sans" and italic:
        role = "sans-italic"
    return role, re.sub(r"^[A-Z]{6}\+", "", name or ""), bold, italic


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def text_blocks(page, scale):
    """PDF text blocks -> candidate heading/text blocks in scan pixels, plus every span for reference."""
    d = page.get_text("dict", flags=pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES)
    spans_out, blocks = [], []
    px = lambda r: [round(r[0] * scale), round(r[1] * scale), round((r[2] - r[0]) * scale), round((r[3] - r[1]) * scale)]
    body_sizes = Counter()
    for b in d["blocks"]:
        for ln in b.get("lines", []):
            for s in ln["spans"]:
                if s["text"].strip():
                    body_sizes[round(s["size"], 1)] += len(s["text"])
    body = body_sizes.most_common(1)[0][0] if body_sizes else 10
    for b in d["blocks"]:
        lines = []
        for ln in b.get("lines", []):
            parts = []
            for s in ln["spans"]:
                if not s["text"]:
                    continue
                role, fname, bold, italic = font_role(s["font"], s["flags"])
                spans_out.append({"text": s["text"], "font": fname, "role": role, "size": round(s["size"] * scale, 1),
                                  "bold": bold, "italic": italic, "box": px(s["bbox"])})
                t = esc(s["text"])
                if bold and role not in ("serif-bold", "poster", "display") and t.strip():
                    t = f"<strong>{t}</strong>"
                if italic and role != "sans-italic" and t.strip():
                    t = f"<em>{t}</em>"
                parts.append((t, s, role, fname))
            if parts and "".join(p[1]["text"] for p in parts).strip():
                lines.append((ln, parts))
        if not lines:
            continue
        chars = Counter()
        for _, parts in lines:
            for _, s, role, fname in parts:
                chars[(role, fname, round(s["size"], 1))] += len(s["text"].strip())
        (role, fname, size), _ = chars.most_common(1)[0]
        box = px(b["bbox"])
        # alignment from line positions
        x0s = [ln["bbox"][0] for ln, _ in lines]
        x1s = [ln["bbox"][2] for ln, _ in lines]
        bx0, bx1 = b["bbox"][0], b["bbox"][2]
        align = "left"
        if len(lines) > 1 and max(x0s) - min(x0s) > 3:
            mids = [(a + c) / 2 for a, c in zip(x0s, x1s)]
            if max(mids) - min(mids) < 3:
                align = "center"
            elif max(x1s) - min(x1s) < 2:
                align = "right"
        elif len(lines) == 1 and abs((x0s[0] - bx0) - (bx1 - x1s[0])) < 2 and (x0s[0] - bx0) > 3:
            align = "center"
        text_lines = ["".join(p[0] for p in parts).strip() for _, parts in lines]
        joined = ""
        for t in text_lines:
            if not joined:
                joined = t
            elif joined.endswith("-"):
                joined += t  # hyphen kept: Claude decides whether it was a line-end break
            else:
                joined += " " + t
        heading = (size >= body * 1.45 or role in ("poster", "display", "blackletter", "script")) and len(text_lines) <= 4
        cand = {"type": "heading", "level": 2, "text": re.sub(r"<[^>]+>", "", joined)} if heading else \
               {"type": "text", "html": f"<p>{joined}</p>"}
        cand.update({"box": box, "font": role, "size": round(size * scale, 1)})
        if align != "left":
            cand["align"] = align
        cand["pdfFont"] = fname
        cand["pdfLines"] = [re.sub(r"<[^>]+>", "", t) for t in text_lines]
        blocks.append(cand)
    return blocks, spans_out


def place_photos(blocks):
    """Text keeps the PDF's own order (usually the order it was laid out in). Each photo goes in
    before the first text block that starts below its top edge in the same column."""
    text = [b for b in blocks if b["type"] != "image"]
    for im in sorted((b for b in blocks if b["type"] == "image"), key=lambda b: (b["box"][1], b["box"][0])):
        x0, y0, w, _ = im["box"]
        at = next((i for i, t in enumerate(text) if t["type"] != "image" and t["box"][1] >= y0
                   and t["box"][0] < x0 + w and t["box"][0] + t["box"][2] > x0), len(text))
        text.insert(at, im)
    return text


# ------------------------------------------------------------------ main
def main():
    global MAX_LONG_EDGE
    ap = argparse.ArgumentParser(description="Import a print PDF as a draft Corgi Times issue.")
    ap.add_argument("pdf")
    ap.add_argument("--edition", required=True, help="sf or london")
    ap.add_argument("--number", required=True, type=int)
    ap.add_argument("--date", help="YYYY-MM-DD as printed on the cover")
    ap.add_argument("--date-approx", help="YYYY-MM when no day is printed")
    ap.add_argument("--title", default="")
    ap.add_argument("--force", action="store_true", help="overwrite content/<id>.json if it exists")
    ap.add_argument("--max-long-edge", type=int, default=MAX_LONG_EDGE)
    a = ap.parse_args()
    MAX_LONG_EDGE = a.max_long_edge
    if a.date and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", a.date):
        sys.exit("--date must look like 2027-01-20")
    if a.date_approx and not re.fullmatch(r"\d{4}(-\d{2})?", a.date_approx):
        sys.exit("--date-approx must look like 2027-01")
    iid = f"{a.edition}-{a.number}"
    out_json = os.path.join(CONTENT, iid + ".json")
    if os.path.exists(out_json) and not a.force:
        sys.exit(f"content/{iid}.json already exists. Use --force to replace it with a new draft.")
    scan_dir = os.path.join(CONTENT, "scans", iid)
    os.makedirs(scan_dir, exist_ok=True)
    for f in os.listdir(scan_dir):  # a re-import replaces the old images
        if re.fullmatch(r"p\d+(-photo\d+)?\.(jpg|png)|import\.json", f):
            os.remove(os.path.join(scan_dir, f))

    doc = pymupdf.open(a.pdf)
    if doc.needs_pass:
        sys.exit("The PDF is password protected. Ask the editor for an unlocked copy.")
    report = {"pdf": os.path.basename(a.pdf), "pages": []}
    pages = []
    for i, page in enumerate(doc):
        n = i + 1
        if page.rotation:
            print(f"note: page {n} is rotated {page.rotation} degrees; check its boxes carefully")
        images = placed_images(page)
        probe = page.get_text("words")
        scanned, native = is_scanned(page, images, probe)
        dpi = page_dpi(page, native if scanned else None)
        scale = LAYOUT_WIDTH / page.rect.width  # boxes and sizes are in layout units, not image pixels
        size = [LAYOUT_WIDTH, round(page.rect.height * scale)]
        raw = original_scan(doc, page) if scanned else None
        if raw:  # the scan's own file, byte for byte: nothing re-encoded
            rel = f"scans/{iid}/p{n}.{raw['ext']}"
            with open(os.path.join(CONTENT, rel), "wb") as f:
                f.write(raw["image"])
            pix = pymupdf.Pixmap(os.path.join(CONTENT, rel))
            dpi = pix.width / page.rect.width * 72
        else:
            pix = render(page, dpi)
            rel = f"scans/{iid}/p{n}.jpg"
            pix.save(os.path.join(CONTENT, rel), jpg_quality=JPG_QUALITY)
        blocks, spans = ([], []) if scanned else text_blocks(page, scale)
        photos = []
        if not scanned:
            k = 0
            kept = []
            for im in sorted(images, key=lambda x: -x["nativeDpi"]):
                vis = pymupdf.Rect(im["visible"])
                if vis.width < 36 or vis.height < 36:  # under half an inch: rules, icons, dots
                    continue
                if any(abs(vis.x0 - o.x0) + abs(vis.y0 - o.y0) + abs(vis.x1 - o.x1) + abs(vis.y1 - o.y1) < 4 for o in kept):
                    continue  # the same spot painted twice (an overlay): keep the sharper one
                kept.append(vis)
                k += 1
                pdpi = min(PHOTO_MAX_DPI, max(PHOTO_MIN_DPI, dpi, im["nativeDpi"]))
                long_pt = max(vis.width, vis.height)
                pdpi = min(pdpi, PHOTO_MAX_EDGE * 72 / long_pt)
                ppix = render(page, pdpi, vis)
                prel = f"scans/{iid}/p{n}-photo{k}.jpg"
                ppix.save(os.path.join(CONTENT, prel), jpg_quality=JPG_QUALITY)
                box = [round(vis.x0 * scale), round(vis.y0 * scale), round(vis.width * scale), round(vis.height * scale)]
                photos.append({"file": prel, "box": box, "pixels": [ppix.width, ppix.height], "renderDpi": round(pdpi),
                               "nativeDpi": im["nativeDpi"], "embeddedPixels": im["pixels"]})
                blocks.append({"type": "image", "box": box, "src": prel, "alt": ""})
        blocks = place_photos(blocks)
        pages.append({"n": n, "name": "", "scan": rel, "size": size, "sheet": "full", "blocks": blocks})
        fonts = Counter((s["font"], s["role"]) for s in spans)
        report["pages"].append({"n": n, "pointSize": [round(page.rect.width, 1), round(page.rect.height, 1)],
                                "kind": "scanned" if scanned else "digital", "renderDpi": round(dpi, 1),
                                "scanPixels": [pix.width, pix.height], "layoutSize": size, "photos": photos,
                                "fonts": [{"font": f, "role": r, "spans": c} for (f, r), c in fonts.most_common()],
                                "spans": spans})
        print(f"page {n}: {('scanned, original image kept as is' if raw else 'scanned') if scanned else 'digital'}, {pix.width}x{pix.height} px at {dpi:.0f} dpi, "
              f"{len([b for b in blocks if b['type'] != 'image'])} text blocks, {len(photos)} photos")

    issue = {"id": iid, "edition": a.edition, "number": a.number, "title": a.title,
             "date": a.date or None, **({"dateApprox": a.date_approx} if a.date_approx else {}),
             "motto": "", "mascot": MASCOTS.get(a.edition, ""), "address": "", "draft": True,
             "notes": [], "pages": pages}
    with open(out_json, "w", encoding="utf8") as f:
        json.dump(issue, f, indent=1, ensure_ascii=False)
    with open(os.path.join(scan_dir, "import.json"), "w", encoding="utf8") as f:
        json.dump(report, f, indent=1, ensure_ascii=False)
    kinds = Counter(p["kind"] for p in report["pages"])
    print(f"\nwrote content/{iid}.json (draft) and content/scans/{iid}/ ({len(pages)} pages: "
          + ", ".join(f"{v} {k}" for k, v in kinds.items()) + ")")


def look(argv):
    """look <id> <page> [x y w h] [--boxes] [--out file.png]: a page image or a zoomed part of it,
    in scan pixels, optionally with the content file's block boxes drawn and numbered."""
    import tempfile
    boxes = "--boxes" in argv
    out = None
    if "--out" in argv:
        out = argv[argv.index("--out") + 1]
        argv = argv[:argv.index("--out")] + argv[argv.index("--out") + 2:]
    argv = [x for x in argv if x != "--boxes"]
    iid, n = argv[0], int(argv[1])
    d = json.load(open(os.path.join(CONTENT, iid + ".json"), encoding="utf8"))
    pg = next(p for p in d["pages"] if p["n"] == n)
    W, H = pg["size"]
    src = os.path.join(CONTENT, pg["scan"])
    if not os.path.exists(src):
        sys.exit(f"page {n} scan is not a local file ({pg['scan']}); open it in the browser instead")
    doc = pymupdf.open()
    page = doc.new_page(width=W, height=H)
    page.insert_image(page.rect, filename=src)
    clip = pymupdf.Rect(*[float(v) for v in argv[2:6]]) if len(argv) >= 6 else page.rect
    if len(argv) >= 6:
        clip = pymupdf.Rect(clip.x0, clip.y0, clip.x0 + clip.x1, clip.y0 + clip.y1) & page.rect
    native = pymupdf.Pixmap(src).width / W  # image pixels per layout unit
    z0 = min(native, 1600 / max(clip.width, clip.height))
    if boxes:
        for i, b in enumerate(pg.get("blocks", [])):
            x, y, w, h = b["box"]
            col = (0, 0.45, 1) if b["type"] == "image" else (1, 0.36, 0)
            page.draw_rect(pymupdf.Rect(x, y, x + w, y + h), color=col, width=3)
            fs = 14 / z0
            page.insert_text((x + 3, y + fs), f"{i} {b['type']}", fontsize=fs, color=col)
    z = z0
    pix = page.get_pixmap(matrix=pymupdf.Matrix(z, z), clip=clip, alpha=False)
    if not out:
        tag = "-".join(str(int(v)) for v in argv[2:6]) or "page"
        out = os.path.join(tempfile.gettempdir(), "corgi-look", f"{iid}-p{n}-{tag}{'-boxes' if boxes else ''}.png")
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    pix.save(out)
    print(f"{out}  ({pix.width}x{pix.height} px; {'full detail' if z >= native - 0.01 else f'reduced to {z / native:.0%}, zoom into a smaller area for full detail'})")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "look":
        look(sys.argv[2:])
    else:
        main()
