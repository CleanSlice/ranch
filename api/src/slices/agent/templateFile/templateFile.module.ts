import { Module } from '@nestjs/common';
import { TemplateModule } from '#/agent/template/template.module';
import { SettingModule } from '#/setting/setting.module';
import { TemplateFileController } from './templateFile.controller';
import { ITemplateFileGateway } from './domain/templateFile.gateway';
import { S3TemplateFileGateway } from './data/templateFile.gateway';
import { TemplateFileStartCheck } from './domain/templateFileStartCheck.service';

@Module({
  imports: [TemplateModule, SettingModule],
  controllers: [TemplateFileController],
  providers: [
    {
      provide: ITemplateFileGateway,
      useClass: S3TemplateFileGateway,
    },
    // Names, at start, the template files already stored on a secret-store
    // path (RANCH-79); the start report comes from the global
    // StartChecksModule.
    TemplateFileStartCheck,
  ],
  exports: [ITemplateFileGateway],
})
export class TemplateFileModule {}
