import { analyzeResumeAgainstJd } from "@/ai/screening/resumeAnalyzer";
import type { InterviewConfig } from "@/shared/types";

const WRITTEN_QUESTIONS = 5;

const ALWAYS = [
  "Which piece of your past work is closest to this role? Say what you were responsible for and how it turned out.",
  "Tell us about something that went wrong in your work. What did you do, and what changed afterwards?"
];

/** The questions for the written interview, aimed at what the role needs and the resume leaves open. */
export function generateInterviewConfig(jdText: string, resumeText: string, durationMinutes = 20, maxQuestions = 8): InterviewConfig {
  const screening = analyzeResumeAgainstJd(resumeText, jdText);
  // Requirements from the skills dictionary are named properly; plain lowercase words are the
  // fallback for roles it doesn't cover, and "Your resume mentions french" isn't a question.
  const isKeywordRole = [...screening.matched, ...screening.missing].every((item) => item.name === item.name.toLowerCase());

  const specific = isKeywordRole ? [] : [
    ...screening.matched
      .filter((item) => item.required && item.strength === "shown")
      .map((item) => `Your resume mentions ${item.name}. Walk us through one decision you made with it, and the alternatives you turned down.`),
    ...screening.matched
      .filter((item) => item.required && item.strength === "listed")
      .map((item) => `You list ${item.name} as a skill. Describe the most demanding thing you have done with it.`),
    ...screening.missing
      .filter((item) => item.required)
      .map((item) => `This role uses ${item.name}, which we didn't find on your resume. What is the closest experience you have, and how would you get up to speed?`)
  ];

  const total = Math.max(1, Math.min(maxQuestions, 30));
  const questions = [ALWAYS[0], ...specific.slice(0, WRITTEN_QUESTIONS - 2), ALWAYS[1]].slice(0, Math.min(total, WRITTEN_QUESTIONS));

  return {
    questions,
    durationMinutes,
    maxQuestions: total,
    focusAreas: [...screening.matched, ...screening.missing].filter((item) => item.required).map((item) => item.name).slice(0, 6)
  };
}
