import { z } from 'zod';
import {
  EXAMPLE_QUESTION_LENGTH_MAX,
  EXAMPLE_QUESTIONS_MAX,
  LONG_DESCRIPTION_MAX,
  NEED_LENGTH_MAX,
  NEEDS_MAX,
  TEMPLATE_USE_CASES,
} from './template.types';

/**
 * The texts a template carries for people, as the assistant's tools and a
 * template file may give them. Plain checks only: `tool-arguments.spec.ts`
 * walks these shapes and knows no refinement or transform.
 */
export const templateTextShapes = {
  useCase: z.enum(TEMPLATE_USE_CASES).nullable(),
  longDescription: z.string().max(LONG_DESCRIPTION_MAX),
  needs: z.array(z.string().trim().min(1).max(NEED_LENGTH_MAX)).max(NEEDS_MAX),
  exampleQuestions: z
    .array(z.string().trim().min(1).max(EXAMPLE_QUESTION_LENGTH_MAX))
    .max(EXAMPLE_QUESTIONS_MAX),
};

export type TemplateTextKeys = keyof typeof templateTextShapes;

/** What Postgres refuses in a text: a NUL, half of a surrogate pair. */
const UNSTORABLE = /[\0\p{Cs}]/u;

/**
 * Why a template cannot hold the value, or null: for the routes and a template
 * file. The characters are checked here and not in the shapes, because the
 * tools publish those to the model as a JSON Schema.
 */
export function templateTextProblem(
  key: TemplateTextKeys,
  value: unknown,
): string | null {
  const read = templateTextShapes[key].safeParse(value);
  if (!read.success) return read.error.issues[0].message;
  return UNSTORABLE.test(String(read.data))
    ? 'holds a character that cannot be stored'
    : null;
}
