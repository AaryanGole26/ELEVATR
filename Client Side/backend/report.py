"""The downloadable version of an analysis."""
import io
import os
from datetime import date
from xml.sax.saxutils import escape

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import HRFlowable, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

FONTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", "fonts")
pdfmetrics.registerFont(TTFont("Body", os.path.join(FONTS, "Roboto-Regular.ttf")))
pdfmetrics.registerFont(TTFont("Bold", os.path.join(FONTS, "Roboto-Bold.ttf")))

GREEN, INK, SOFT, RULE = HexColor("#0b3d2e"), HexColor("#10231c"), HexColor("#5b6d65"), HexColor("#cdd6d1")
WORD = {"pass": "Good", "warn": "Could be better", "fail": "Fix this"}


def _style(name, font="Body", size=10, color=INK, before=0, after=4):
    return ParagraphStyle(name, fontName=font, fontSize=size, leading=size * 1.42, textColor=color, spaceBefore=before, spaceAfter=after)


TITLE, HEAD = _style("title", "Bold", 21, GREEN, after=2), _style("head", "Bold", 13, GREEN, 14, 6)
STRONG, TEXT, SMALL = _style("strong", "Bold", 10, after=1), _style("text"), _style("small", size=9, color=SOFT)


def build_report(result, title=""):
    match, readability, suggestions = result["match"], result["readability"], result.get("suggestions") or {}

    def p(text, style=TEXT):
        return Paragraph(escape(str(text)), style)

    story = [p("Resume check", TITLE), p(f"{title + ', ' if title else ''}{date.today():%d %B %Y}", SMALL), Spacer(1, 10)]
    story.append(Table(
        [[p(match["score"], _style("n1", "Bold", 30)), p(readability["score"], _style("n2", "Bold", 30))],
         [p("Match with this job, out of 100", SMALL), p("Readability, out of 100", SMALL)]],
        colWidths=["50%", "50%"], rowHeights=[44, 18],
        style=TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("VALIGN", (0, 0), (-1, -1), "TOP")]),
    ))

    def section(name, blocks):
        if blocks:
            story.append(KeepTogether([HRFlowable(width="100%", color=RULE, spaceBefore=8), p(name, HEAD), blocks[0]]))
            story.extend(blocks[1:])

    def pair(top, bottom):
        return KeepTogether([p(top, STRONG), p(bottom, SMALL), Spacer(1, 4)])

    section("Found on your resume", [
        pair(item["name"] + ("" if item["required"] else " (nice to have)") + (", only listed as a skill" if item["strength"] == "listed" else ""), item["evidence"])
        for item in match["matched"]
    ])
    section("Not found", [p(", ".join(item["name"] + ("" if item["required"] else " (nice to have)") for item in match["missing"]))] if match["missing"] else [])
    section("How readable it is", [pair(f"{check['title']}: {WORD.get(check['status'], '')}", check["detail"]) for check in readability["checks"]])
    section("Suggested rewrites", [
        KeepTogether([p(item["original"], SMALL), p(item["suggestion"], STRONG), Spacer(1, 6)]) for item in suggestions.get("rewrites", [])
    ])
    section("Closing the gaps", [pair(item["skill"], item["step"]) for item in suggestions.get("gaps", [])])

    buffer = io.BytesIO()
    SimpleDocTemplate(buffer, pagesize=A4, leftMargin=48, rightMargin=48, topMargin=48, bottomMargin=48, title="Resume check", author="Elevatr").build(story)
    return buffer.getvalue()
