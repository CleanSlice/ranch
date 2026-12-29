import type { z } from 'zod';
import {
  templateTextProblem,
  templateTextShapes,
  type TemplateTextKeys,
} from '#/agent/template/domain/templateTexts';
import type { IManifestMetadata } from './templateInstall.types';

type TextShapes = typeof templateTextShapes;

export type IManifestTexts = {
  [K in keyof TextShapes]?: z.infer<TextShapes[K]>;
};

/**
 * The texts a template file carries for people (RANCH-117), only the keys it
 * has. A value no template can hold is left out whole and named in a warning,
 * never repeated: a card text is not a reason to refuse an install.
 */
export function textsFromManifest(metadata: IManifestMetadata): {
  texts: IManifestTexts;
  warnings: string[];
} {
  const texts: Record<string, unknown> = {};
  const warnings: string[] = [];
  for (const key of Object.keys(templateTextShapes) as TemplateTextKeys[]) {
    if (metadata[key] === undefined) continue;
    if (templateTextProblem(key, metadata[key]) === null) {
      texts[key] = templateTextShapes[key].parse(metadata[key]);
    } else {
      warnings.push(
        `metadata.${key} is left out: its value is of the wrong type or outside the limits a template has.`,
      );
    }
  }
  return { texts, warnings };
}

/**
 * The metadata a template's stored manifest keeps. The texts live in the
 * template's own fields; a copy here would show a reader what was left out,
 * or cleared since.
 */
export function metadataWithoutTexts(
  metadata: IManifestMetadata,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(metadata).filter(
      ([key]) => !Object.hasOwn(templateTextShapes, key),
    ),
  );
}
