import { Global, Module, type DynamicModule } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AccessService } from "./access/access.service.js";
import { AuditService } from "./audit/audit.service.js";
import { AuthController, SessionGuard } from "./auth/auth.http.js";
import { AuthService } from "./auth/auth.service.js";
import { AppErrorFilter, OriginGuard } from "./common/http.js";
import { APP_CONFIG, loadConfig, type AppConfig } from "./config/config.js";
import { DatabaseModule } from "./database/database.module.js";
import { EnvelopesService } from "./envelopes/envelopes.service.js";
import { ExecutionService } from "./execution/execution.service.js";
import { HealthController } from "./health/health.controller.js";
import { OrganizationsController } from "./organizations/organizations.controller.js";
import { OrganizationsService } from "./organizations/organizations.service.js";
import { ProposalView } from "./proposals/proposal-view.js";
import { ProposalsService } from "./proposals/proposals.service.js";
import { StellarModule } from "./stellar/stellar.module.js";
import { EnvelopesController, ProposalsController, TreasuriesController } from "./treasuries/treasuries.controller.js";
import { TreasuriesService } from "./treasuries/treasuries.service.js";
import { WorkerService } from "./worker/worker.service.js";
import { SyncService } from "./workflow/sync.service.js";
import { WorkflowService } from "./workflow/workflow.service.js";

@Global()
@Module({})
class ConfigModule {
  static with(config: AppConfig): DynamicModule {
    return { module: ConfigModule, providers: [{ provide: APP_CONFIG, useValue: config }], exports: [APP_CONFIG] };
  }
}

const services = [AuditService, AccessService, AuthService, OrganizationsService, WorkflowService, SyncService, TreasuriesService,
  ProposalView, ProposalsService, EnvelopesService, ExecutionService];

/** Business rules, shared by the API and the worker. */
@Module({ imports: [DatabaseModule, StellarModule], providers: services, exports: services })
export class DomainModule {}

@Module({})
export class ApiModule {
  static with(config: AppConfig = loadConfig()): DynamicModule {
    return {
      module: ApiModule,
      imports: [ConfigModule.with(config), DomainModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: config.NODE_ENV === "test" ? 1_000_000 : 300 }])],
      controllers: [AuthController, OrganizationsController, TreasuriesController, ProposalsController, EnvelopesController, HealthController],
      providers: [SessionGuard, { provide: APP_GUARD, useClass: ThrottlerGuard }, { provide: APP_GUARD, useClass: OriginGuard }, { provide: APP_FILTER, useClass: AppErrorFilter }],
    };
  }
}

@Module({})
export class WorkerModule {
  static with(config: AppConfig = loadConfig()): DynamicModule {
    return { module: WorkerModule, imports: [ConfigModule.with(config), DomainModule], providers: [WorkerService] };
  }
}
