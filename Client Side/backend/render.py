"""Turns the builder's fields into a PDF resume.

Three single-column layouts, because that is what hiring software reads reliably. Only what the
person entered is printed: an empty field leaves no trace, and no text is ever made up for them.
"""
import io
import os
import re
from xml.sax.saxutils import escape, quoteattr

from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import HRFlowable, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

FONTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", "fonts")
for name, filename in {
    "Roboto": "Roboto-Regular", "Roboto-Bold": "Roboto-Bold", "Roboto-Italic": "Roboto-Italic",
    "Condensed": "Roboto_Condensed-Regular", "Condensed-Bold": "Roboto_Condensed-Bold", "Condensed-Italic": "Roboto_Condensed-Italic",
}.items():
    pdfmetrics.registerFont(TTFont(name, os.path.join(FONTS, f"{filename}.ttf")))

INK, SOFT = HexColor("#1a1a1a"), HexColor("#555555")
TEMPLATES = {
    "classic": {"label": "Classic", "fonts": ("Times-Roman", "Times-Bold", "Times-Italic"), "size": 10.5, "name": 22, "accent": INK, "center": True, "margin": 54, "gap": 10},
    "modern": {"label": "Modern", "fonts": ("Roboto", "Roboto-Bold", "Roboto-Italic"), "size": 9.6, "name": 25, "accent": HexColor("#0b3d2e"), "center": False, "margin": 50, "gap": 11},
    "compact": {"label": "Compact", "fonts": ("Condensed", "Condensed-Bold", "Condensed-Italic"), "size": 9.6, "name": 19, "accent": INK, "center": False, "margin": 38, "gap": 6},
}
BULLET = re.compile(r"^[•●▪◦‣∙·*\-–—➢➤]\s*")
LIMIT = 4000


def _text(value, limit=LIMIT):
    if isinstance(value, (list, tuple)):
        value = ", ".join(str(item) for item in value if item)
    # Control characters can't be drawn, and they break the PDF's XML-like markup.
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", " ", str(value or ""))[:limit].strip()


def _items(data, key):
    return [item for item in (data.get(key) or [])[:40] if isinstance(item, dict)]


def _link(url, label=None):
    """Only web links are made clickable, so a resume can't carry a javascript: or file: address."""
    url = _text(url, 300)
    if not url:
        return ""
    target = url if re.match(r"https?://", url, re.I) else f"https://{url}"
    if not re.fullmatch(r"https?://[^\s<>\"']+\.[^\s<>\"']+", target, re.I):
        return escape(url)
    return f"<a href={quoteattr(target)}>{escape(label or re.sub(r'^https?://(www[.])?', '', url).rstrip('/'))}</a>"


def _needs_unicode(value):
    if isinstance(value, dict):
        return any(_needs_unicode(item) for item in value.values())
    if isinstance(value, list):
        return any(_needs_unicode(item) for item in value)
    try:
        str(value).encode("cp1252")
        return False
    except UnicodeEncodeError:
        return True


def build_resume(data, template="modern"):
    look = TEMPLATES.get(re.sub(r"\.tex$", "", str(template)), TEMPLATES["modern"])
    regular, bold, italic = look["fonts"]
    # Times only covers Western European letters, so other names switch to a font that has them.
    if regular == "Times-Roman" and _needs_unicode(data):
        regular, bold, italic = TEMPLATES["modern"]["fonts"]
    size, accent, width = look["size"], look["accent"], A4[0] - look["margin"] * 2
    align = {"alignment": TA_CENTER} if look["center"] else {}

    def style(name, font=regular, scale=1.0, color=INK, **extra):
        return ParagraphStyle(name, fontName=font, fontSize=size * scale, leading=size * scale * 1.36, textColor=color, **extra)

    body = style("body")
    bullet = style("bullet", leftIndent=11, bulletIndent=1, spaceAfter=1.5)
    detail = style("detail", font=italic, color=SOFT)
    right = style("right", color=SOFT, alignment=TA_RIGHT)

    story = []
    info = data.get("personalInfo") if isinstance(data.get("personalInfo"), dict) else {}
    if _text(info.get("name")):
        story.append(Paragraph(escape(_text(info["name"], 120)), ParagraphStyle("name", fontName=bold, fontSize=look["name"], leading=look["name"] * 1.2, textColor=accent, **align)))
    contact = [escape(_text(info.get(key), 160)) for key in ("email", "phone", "location")] + [_link(info.get(key)) for key in ("linkedin", "github", "website")]
    if any(contact):
        story.append(Paragraph(" &nbsp;|&nbsp; ".join(item for item in contact if item), style("contact", color=SOFT, **align)))

    def section(title, blocks):
        blocks = [block for block in blocks if block]
        if not blocks:
            return
        # The heading stays with its first entry, so it's never stranded at the foot of a page.
        first, rest = blocks[0], blocks[1:]
        story.append(KeepTogether([
            Spacer(1, look["gap"]),
            Paragraph(title, ParagraphStyle("section", fontName=bold, fontSize=size * 1.16, leading=size * 1.5, textColor=accent, **align)),
            HRFlowable(width="100%", thickness=0.7, color=accent, spaceBefore=1, spaceAfter=4),
            *first,
        ]))
        for block in rest:
            story.append(Spacer(1, look["gap"] * 0.6))
            story.append(KeepTogether(block[:3]))
            story.extend(block[3:])

    def entry(left, when="", under="", description=""):
        if not (left or when or under or description):
            return None
        block = []
        if left or when:
            row = Table([[Paragraph(left, body), Paragraph(escape(when), right)]], colWidths=[width - 112, 112])
            row.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP")] + [(edge, (0, 0), (-1, -1), 0) for edge in ("LEFTPADDING", "RIGHTPADDING", "TOPPADDING", "BOTTOMPADDING")]))
            block.append(row)
        if under:
            block.append(Paragraph(under, detail))
        lines = [BULLET.sub("", line).strip() for line in _text(description).split("\n") if line.strip()]
        if len(lines) == 1 and len(lines[0]) < 200 and not left:
            block.append(Paragraph(escape(lines[0]), body))
        else:
            block.extend(Paragraph(escape(line), bullet, bulletText="•") for line in lines)
        return block

    def strong(*parts):
        parts = [_text(part, 200) for part in parts if _text(part)]
        return ", ".join([f'<font name="{bold}">{escape(parts[0])}</font>', *map(escape, parts[1:])]) if parts else ""

    def when(item):
        start, end = _text(item.get("startDate"), 40), _text(item.get("endDate"), 40)
        end = "Present" if item.get("current") else end
        return f"{start} – {end}" if start and end else start or end

    summary = _text(data.get("summary"))
    section("Summary", [[Paragraph(escape(re.sub(r"\s+", " ", summary)), body)]] if summary else [])
    section("Experience", [entry(strong(item.get("title"), item.get("company")), when(item), escape(_text(item.get("location"), 120)), item.get("description")) for item in _items(data, "workExperience")])
    section("Projects", [
        entry(strong(item.get("name") or item.get("title")), when(item),
              "".join([escape(_text(item.get("technologies"), 300)), ". " if _text(item.get("technologies")) and _text(item.get("url")) else "", _link(item.get("url"))]), item.get("description"))
        for item in _items(data, "projects")
    ])
    section("Education", [
        entry(strong(item.get("degree"), item.get("institution")), when(item), f"Grade: {escape(_text(item['gpa'], 40))}" if _text(item.get("gpa")) else "", item.get("description"))
        for item in _items(data, "education")
    ])
    skills = [_text(item.get("name") if isinstance(item, dict) else item, 60) for item in (data.get("skills") or [])[:80]]
    skills = [skill for skill in skills if skill]
    section("Skills", [[Paragraph(escape(", ".join(skills)), body)]] if skills else [])
    section("Certifications", [entry(strong(item.get("name"), item.get("issuer")), _text(item.get("issueDate") or item.get("date"), 40)) for item in _items(data, "certifications")])

    if not story:
        raise ValueError("Add something to your resume first.")
    buffer = io.BytesIO()
    name = _text(info.get("name"), 120)
    SimpleDocTemplate(buffer, pagesize=A4, leftMargin=look["margin"], rightMargin=look["margin"], topMargin=look["margin"] * 0.85, bottomMargin=look["margin"] * 0.85,
                      title=f"{name} resume".strip(), author=name).build(story)
    return buffer.getvalue()
