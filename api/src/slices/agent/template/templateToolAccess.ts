import type { Request } from 'express';
import { callerParty, err, ok, type ToolResult } from '#/mcp/tooling';
import type { ITemplateData } from './domain/template.types';
import { templateTextShapes } from './domain/templateTexts';
import {
  notYoursMessage,
  type TemplateNeedTypes,
  type TemplateVisibilityService,
} from './domain/templateVisibility.service';

/**
 * The texts of create_template and update_template that people read before
 * they create an agent or write to one (RANCH-108, RANCH-117).
 */
export const templateTextParams = {
  useCase: templateTextShapes.useCase
    .optional()
    .describe(
      'What the template is for, on its card where people choose a template ' +
        'for a new agent; null clears it. A change shows at once, without a restart.',
    ),
  longDescription: templateTextShapes.longDescription
    .optional()
    .describe(
      'What its agents do, in more words than description, for people ' +
        'choosing a template for a new agent. Plain text with line breaks, no ' +
        'Markdown, at most 2000 characters; "" clears it. A change shows at ' +
        'once, without a restart.',
    ),
  needs: templateTextShapes.needs
    .optional()
    .describe(
      'FULL list of what has to be prepared before such an agent works, one ' +
        'sentence each, for people choosing a template for a new agent ' +
        '(replaces, not appends; [] clears it). At most 6 of 200 characters. ' +
        'A change shows at once, without a restart.',
    ),
  exampleQuestions: templateTextShapes.exampleQuestions
    .optional()
    .describe(
      'FULL list of questions an empty chat with its agents offers as buttons ' +
        '(replaces, not appends; [] removes them). At most 4, short, in the ' +
        'language of the people who write to the agent. People choosing a ' +
        'template and share visitors see them, and a change shows at once, ' +
        'without a restart.',
    ),
};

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
