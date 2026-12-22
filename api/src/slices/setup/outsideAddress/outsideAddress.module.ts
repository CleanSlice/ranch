import { Global, Module } from '@nestjs/common';
import { SettingModule } from '#/setting/setting.module';
import { OutsideAddressService } from './outsideAddress.service';

/**
 * The rule for addresses somebody supplied (RANCH-79). Global, so that any
 * slice that calls such an address injects `OutsideAddressService` without
 * importing this module. The settings come in for the Owner's internal host
 * list, which is the policy's only stored part.
 */
@Global()
@Module({
  imports: [SettingModule],
  providers: [OutsideAddressService],
  exports: [OutsideAddressService],
})
export class OutsideAddressModule {}
