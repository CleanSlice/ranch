import type { TemplateAccessService } from './domain/templateAccess.service';

declare module '#app' {
  interface NuxtApp {
    $templateAccessService: TemplateAccessService;
  }
}

export {};
