import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { AppModule } from '../../app.module';
import { PrismaModule } from '#/setup/prisma';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { StartChecksModule } from '#/setup/startChecks/startChecks.module';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import { AuthModule } from '#/user/auth/auth.module';
import { ActingPartyService } from '#/user/auth/domain/actingParty.service';
import { AgentServiceModule } from './agentService.module';
import { BridleModule } from './bridle.module';
import { AgentServiceCheck } from './guards/agentService.check';
import { AgentServiceGuard } from './guards/agentService.guard';
import { BridleAgentWsHandler } from './handlers';

jest.mock('@kubernetes/client-node', () => ({
  KubeConfig: class {
    loadFromDefault() {}
    loadFromCluster() {}
    makeApiClient() {
      return {};
    }
  },
  CoreV1Api: class {},
  CustomObjectsApi: class {},
  Log: class {},
  Watch: class {},
}));

/**
 * The agent service check is asked from five slices and provided by one
 * global module (RANCH-79, A8). A dependency that nothing exports to it
 * compiles, passes every spec that builds the check by hand, and stops the
 * API at boot: this reads the modules the way Nest resolves them.
 */

type Token = abstract new (...args: never[]) => unknown;

const metadata = <T>(key: string, target: object): T[] =>
  (Reflect.getMetadata(key, target) as T[] | undefined) ?? [];

const paramsOf = (target: Token): unknown[] =>
  metadata<unknown>('design:paramtypes', target);

const isGlobal = (module: object): boolean =>
  Reflect.getMetadata('__module:global__', module) === true;

describe('AgentServiceModule', () => {
  it('is global and registered by the application', () => {
    expect(isGlobal(AgentServiceModule)).toBe(true);
    expect(metadata<unknown>(MODULE_METADATA.IMPORTS, AppModule)).toContain(
      AgentServiceModule,
    );
    expect(
      metadata<unknown>(MODULE_METADATA.EXPORTS, AgentServiceModule),
    ).toEqual([AgentServiceCheck, AgentServiceGuard]);
  });

  it('can build the check from what it imports and from global modules', () => {
    expect(paramsOf(AgentServiceCheck)).toEqual([
      ConfigService,
      JwtService,
      PrismaService,
      StartReportService,
      ActingPartyService,
    ]);

    // The token service and the acting party: the auth module, imported.
    expect(
      metadata<unknown>(MODULE_METADATA.IMPORTS, AgentServiceModule),
    ).toContain(AuthModule);
    const authExports = metadata<unknown>(MODULE_METADATA.EXPORTS, AuthModule);
    expect(authExports).toContain(JwtModule);
    expect(authExports).toContain(ActingPartyService);

    // The database and the start report: global modules that export them.
    expect(isGlobal(PrismaModule)).toBe(true);
    expect(metadata<unknown>(MODULE_METADATA.EXPORTS, PrismaModule)).toContain(
      PrismaService,
    );
    expect(isGlobal(StartChecksModule)).toBe(true);
    expect(
      metadata<unknown>(MODULE_METADATA.EXPORTS, StartChecksModule),
    ).toContain(StartReportService);
  });

  it('gives the guard and the socket handshake the one check', () => {
    expect(paramsOf(AgentServiceGuard)).toEqual([AgentServiceCheck]);
    expect(paramsOf(BridleAgentWsHandler)).toContain(AgentServiceCheck);
    // The hub registers no check of its own: it gets the global one.
    expect(
      metadata<unknown>(MODULE_METADATA.PROVIDERS, BridleModule),
    ).not.toContain(AgentServiceCheck);
  });
});
