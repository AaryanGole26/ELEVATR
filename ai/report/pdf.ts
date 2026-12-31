import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { KPI_LABELS, type InterviewEvaluation, type KpiData, type TranscriptTurn } from "@/shared/types";

const PAGE: [number, number] = [595, 842];
const LEFT = 48;
const WIDTH = PAGE[0] - LEFT * 2;
const BOTTOM = 56;

const GREEN = rgb(0.043, 0.239, 0.18);
const INK = rgb(0.063, 0.137, 0.11);
const SOFT = rgb(0.357, 0.427, 0.396);
const RULE = rgb(0.804, 0.839, 0.82);

/** The standard PDF fonts only cover WinAnsi and throw on anything else, such as a single emoji. */
function printable(text: unknown) {
  return String(text ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, "");
}

type StoredResult = Partial<InterviewEvaluation> & {
  transcript?: TranscriptTurn[];
  submission_type?: string;
  questions_answered?: number;
  max_questions?: number;
  proctor_violations?: number;
  completion_reason?: string;
};

export async function createInterviewReportPdf(input: {
  pipelineTitle: string;
  candidateEmail?: string;
  completedAt: string | null;
  resultJson: unknown;
  audience: "hr" | "candidate";
}) {
  const result = input.resultJson as StoredResult;
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = pdf.addPage(PAGE);
  let y = PAGE[1] - 56;

  const room = (height: number) => {
    if (y - height >= BOTTOM) return;
    page = pdf.addPage(PAGE);
    y = PAGE[1] - 56;
  };

  const write = (raw: unknown, options: { x?: number; width?: number; size?: number; font?: PDFFont; color?: typeof INK; gap?: number } = {}) => {
    const { x = LEFT, size = 10, font = regular, color = INK, gap = 0 } = options;
    const width = options.width ?? PAGE[0] - LEFT - x;
    const leading = size * 1.45;
    let line = "";
    const flush = () => {
      if (!line) return;
      room(leading);
      page.drawText(line, { x, y: y - size, size, font, color });
      y -= leading;
      line = "";
    };
    for (let word of printable(raw).split(/\s+/).filter(Boolean)) {
      // A single word wider than the column, such as a long URL, is broken across lines.
      while (font.widthOfTextAtSize(word, size) > width) {
        flush();
        let fit = word.length;
        while (fit > 1 && font.widthOfTextAtSize(word.slice(0, fit), size) > width) fit -= 1;
        line = word.slice(0, fit);
        word = word.slice(fit);
        flush();
      }
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width) flush();
      line = line ? `${line} ${word}` : word;
    }
    flush();
    y -= gap;
  };

  const heading = (text: string) => {
    room(60);
    y -= 14;
    page.drawLine({ start: { x: LEFT, y }, end: { x: LEFT + WIDTH, y }, thickness: 0.75, color: RULE });
    y -= 14;
    write(text, { size: 13, font: bold, color: GREEN, gap: 4 });
  };

  write(input.pipelineTitle, { size: 20, font: bold, color: GREEN, gap: 2 });
  write(input.audience === "hr" ? `Interview report for ${printable(input.candidateEmail) || "candidate"}` : "Your interview report", { size: 11, color: SOFT });
  const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(input.completedAt ? new Date(input.completedAt) : new Date());
  write(
    `${result.submission_type === "written" ? "Written" : "Video"} interview, ${when}. ${result.questions_answered ?? 0} of ${result.max_questions ?? 0} questions answered.`,
    { color: SOFT }
  );

  if (typeof result.overallScore === "number") {
    heading("Score");
    room(48);
    page.drawText(String(result.overallScore), { x: LEFT, y: y - 34, size: 40, font: bold, color: INK });
    page.drawText("out of 100", { x: LEFT + bold.widthOfTextAtSize(String(result.overallScore), 40) + 8, y: y - 34, size: 11, font: regular, color: SOFT });
    y -= 50;
    write(result.summary);
  } else {
    heading("Not scored");
    write(result.summary);
  }

  const kpis = Object.entries(result.kpis || {}) as Array<[string, KpiData]>;
  if (kpis.length) {
    heading("By area");
    for (const [key, kpi] of kpis) {
      room(48);
      page.drawText(KPI_LABELS[key] || key, { x: LEFT, y: y - 10, size: 10.5, font: bold, color: INK });
      const value = String(kpi.score);
      page.drawText(value, { x: LEFT + WIDTH - bold.widthOfTextAtSize(value, 10.5), y: y - 10, size: 10.5, font: bold, color: INK });
      y -= 18;
      page.drawRectangle({ x: LEFT, y: y - 3, width: WIDTH, height: 3, color: RULE });
      page.drawRectangle({ x: LEFT, y: y - 3, width: (Math.max(0, Math.min(100, kpi.score)) / 100) * WIDTH, height: 3, color: GREEN });
      y -= 10;
      write(kpi.feedback, { size: 9.5, color: SOFT });
      if (kpi.quote) write(`\u201C${kpi.quote}\u201D`, { x: LEFT + 12, size: 9.5 });
      y -= 8;
    }
  }

  for (const [title, items] of [["What went well", result.strengths], ["What to work on", result.weaknesses]] as const) {
    if (!items?.length) continue;
    heading(title);
    for (const item of items) write(`\u2022 ${item}`, { gap: 3 });
  }

  if (input.audience === "hr" && result.submission_type !== "written") {
    heading("How the session went");
    const strikes = result.proctor_violations ?? 0;
    write(`${result.completion_reason || "Completed"} ${strikes ? `The candidate left the interview screen ${strikes} time${strikes === 1 ? "" : "s"}.` : "The candidate stayed on the interview screen."} This does not affect the score.`);
  }

  if (result.transcript?.length) {
    heading("Transcript");
    for (const turn of result.transcript) {
      room(30);
      write(turn.role === "candidate" ? "Candidate" : "Interviewer", { size: 9, font: bold, color: turn.role === "candidate" ? GREEN : SOFT });
      write(turn.text, { size: 9.5, gap: 6 });
    }
  }

  const pages = pdf.getPages();
  pages.forEach((item, index) => {
    item.drawText("Elevatr", { x: LEFT, y: 30, size: 8.5, font: bold, color: GREEN });
    const label = `Page ${index + 1} of ${pages.length}`;
    item.drawText(label, { x: LEFT + WIDTH - regular.widthOfTextAtSize(label, 8.5), y: 30, size: 8.5, font: regular, color: SOFT });
  });
  pdf.setTitle(printable(`Interview report: ${input.pipelineTitle}`));
  return Buffer.from(await pdf.save());
}
