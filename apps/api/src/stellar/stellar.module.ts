import { Global, Module } from "@nestjs/common";
import { HorizonGateway } from "@trezo/stellar";
import { APP_CONFIG, type AppConfig } from "../config/config.js";

export const STELLAR = Symbol("STELLAR_GATEWAY");

@Global()
@Module({
  providers: [{ provide: STELLAR, inject: [APP_CONFIG], useFactory: (c: AppConfig) => new HorizonGateway(c.HORIZON_URL) }],
  exports: [STELLAR],
})
export class StellarModule {}
