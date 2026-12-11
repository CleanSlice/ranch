import { registerDecorator, ValidationOptions } from 'class-validator';
import { agentResourceProblems } from '#/agent/pod/domain';

/**
 * Resources an agent's pod can start with (RANCH-67): `{ cpu, memory }` as
 * Kubernetes quantities, no lower than the request every agent pod makes.
 * The message names what is wrong, so the console can show it as it is.
 */
export function IsAgentResources(
  options?: ValidationOptions,
): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isAgentResources',
      target: target.constructor,
      propertyName: propertyName as string,
      options,
      validator: {
        validate(value: unknown) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) {
            return false;
          }
          return agentResourceProblems(value).length === 0;
        },
        defaultMessage(args) {
          const value: unknown = args?.value;
          if (!value || typeof value !== 'object' || Array.isArray(value)) {
            return `${args?.property ?? 'resources'} must be an object with cpu and memory`;
          }
          return agentResourceProblems(value).join(' ');
        },
      },
    });
  };
}
