import { registerDecorator } from 'class-validator';
import {
  templateTextProblem,
  type TemplateTextKeys,
} from '../domain/templateTexts';

/**
 * A text a template can hold (RANCH-117), by the limits its name has in
 * `templateTextShapes`: what a route accepts, an export installs again.
 * class-validator's own `MaxLength` counts an emoji as one character, zod as two.
 */
export function IsTemplateText() {
  return (target: object, propertyName: TemplateTextKeys): void => {
    registerDecorator({
      name: 'isTemplateText',
      target: target.constructor,
      propertyName,
      validator: {
        validate: (value: unknown) =>
          templateTextProblem(propertyName, value) === null,
        defaultMessage: (args) =>
          `${propertyName}: ${templateTextProblem(propertyName, args?.value)}`,
      },
    });
  };
}
