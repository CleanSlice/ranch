import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { withSecretColumns } from './secretColumns/secretColumns.extension';
import { resolveSecretsKey } from './secretColumns/secretsKey';

/**
 * The database client every slice injects.
 *
 * It is the client with the sealed secret columns on it (RANCH-79, K3): a
 * value written to a column of `secretColumns/secretColumns.ts` is sealed
 * on its way in and opened on its way out, when `RANCH_SECRETS_KEY` is set.
 * With no key it reads and writes as a bare client does. Gateways, seeders,
 * transaction clients and the scripts that build this class by hand all go
 * through it, so none of them seals or opens anything itself.
 *
 * How: the constructor answers with the extended client standing in for
 * this object (`withSecretColumns`), which keeps the hooks declared below.
 * What was proved about it, and how, is in `secretColumns/README.md`.
 *
 * Raw SQL (`$queryRaw`, `$executeRaw`) goes past the extension: it sees a
 * listed column in its stored form and must not read or write one.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    super();
    return withSecretColumns(this, PrismaService.prototype, {
      key: resolveSecretsKey(process.env).key,
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
