/**
 * Zod schemas for structured LLM output (validated after the model call).
 */
import { z } from "zod";

// Curriculum chunk schema (theory, rule, example, exercise from textbook)
export const curriculumChunkSchema = z.object({
  topic: z.string().describe("Short descriptive title for the topic"),
  content_type: z
    .enum(["theory", "rule", "example", "exercise"])
    .describe("Type of content"),
  content: z
    .string()
    .describe("Full content in Markdown + LaTeX ($...$ and $$...$$)"),
  competency_goals: z
    .array(z.string())
    .describe("Relevant LK20 goal codes, e.g. ['R1-02', 'R1-05']"),
});

// Array of chunks from a single chapter
export const chapterChunksSchema = z.object({
  chunks: z.array(curriculumChunkSchema),
});

// Exam chunk schema (exam_question, solution from exams)
export const examChunkSchema = z.object({
  topic: z
    .string()
    .describe("e.g. 'Del 1 Oppgave 3'"),
  content_type: z
    .enum(["exam_question", "solution"])
    .describe("Type of exam content"),
  content: z
    .string()
    .describe("Full content in Markdown + LaTeX"),
  competency_goals: z
    .array(z.string())
    .describe("Relevant LK20 goal codes"),
  exam_metadata: z.object({
    year: z.number().describe("Exam year, e.g. 2024"),
    semester: z.enum(["V", "H"]).describe("V = spring, H = fall"),
    part: z.number().describe("1 = no calculator, 2 = with calculator"),
    calculator: z.boolean().describe("Whether calculator is allowed"),
  }),
});

// Array of chunks from a single exam
export const examChunksSchema = z.object({
  chunks: z.array(examChunkSchema),
});

// Types derived from schemas
export type CurriculumChunk = z.infer<typeof curriculumChunkSchema>;
export type ExamChunk = z.infer<typeof examChunkSchema>;

// Database row type (what gets inserted into content_chunks)
export interface ContentChunkRow {
  subject: string;
  chapter: string;
  topic: string;
  content_type: string;
  content: string;
  embedding: number[];
  competency_goals: string[];
  exam_metadata: ExamChunk["exam_metadata"] | null;
}
