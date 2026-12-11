import { TemplateAccessGateway } from '../data/templateAccess.gateway';
import { TemplateAccessService } from '../domain/templateAccess.service';

/**
 * Composition root for the templateAccess slice. Provides
 * `$templateAccessService`.
 */
export default defineNuxtPlugin({
  name: 'template-access-di',
  setup() {
    const service = new TemplateAccessService(new TemplateAccessGateway());
    return {
      provide: {
        templateAccessService: service,
      },
    };
  },
});
