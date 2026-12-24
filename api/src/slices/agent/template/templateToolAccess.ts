import type { Request } from 'express';
import { z } from 'zod';
import { callerParty, err, ok, type ToolResult } from '#/mcp/tooling';
import {
  EXAMPLE_QUESTION_LENGTH_MAX,
  EXAMPLE_QUESTIONS_MAX,
  type ITemplateData,
} from './domain/template.types';
import {
  notYoursMessage,
  type TemplateNeedTypes,
  type TemplateVisibilityService,
} from './domain/templateVisibility.service';

/** `exampleQuestions` of create_template and update_template (RANCH-108). */
export const exampleQuestionsParam = z
  .array(z.string().trim().min(1).max(EXAMPLE_QUESTION_LENGTH_MAX))
  .max(EXAMPLE_QUESTIONS_MAX)
  .optional()
  .describe(
    'FULL list of questions an empty chat with its agents offers as buttons ' +
      '(replaces, not appends; [] removes them). At most 4, short, in the ' +
      'language of the people who write to the agent. Share visitors see them, ' +
      'and a change shows at once, without a restart.',
  );

/**
 * The template visibility rule (RANCH-61) for the assistant's template
 * tools, judged for the party the call is made for, never the agent's own
 * token. A template outside that party's view answers as the tool's own
 * "not found"; one they see but did not create is refused, naming whose it is.
 *
 * `visibility` is injected in every module; it is absent only where a spec
 * builds a tool by hand, and then the rule does not restrict.
 */
export async function templateForTool(
  visibility: TemplateVisibilityService | undefined,
  httpRequest: Request,
  id: string,
  need: TemplateNeedTypes,
  /** The plain lookup, used only when no rule is wired (a spec). */
  lookup: (id: string) => Promise<ITemplateData | null>,
  notFound: (id: string) => ToolResult = (missing) =>
    ok({
      error: `Template ${missing} not found — call list_templates to find the id`,
    }),
): Promise<
  | { template: ITemplateData; refusal?: undefined }
  | { refusal: ToolResult; template?: undefined }
> {
  if (!visibility) {
    const template = await lookup(id);
    return template ? { template } : { refusal: notFound(id) };
  }
  const found = await visibility.find(callerParty(httpRequest), id, need);
  if (found.ok) return { template: found.template };
  if (found.reason === 'not_yours') {
    return { refusal: err(notYoursMessage(found.creatorName)) };
  }
  return { refusal: notFound(id) };
}

/** The templates the party sees, for list tools. */
export async function templatesForTool(
  visibility: TemplateVisibilityService | undefined,
  httpRequest: Request,
  all: () => Promise<ITemplateData[]>,
): Promise<ITemplateData[]> {
  if (!visibility) return all();
  return visibility.present(
    callerParty(httpRequest),
    await visibility.listFor(callerParty(httpRequest)),
  );
}
