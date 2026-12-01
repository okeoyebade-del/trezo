import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import type { AppConfig } from "./config/config.js";

export function configureApp(app: NestExpressApplication, config: AppConfig): void {
  app.setGlobalPrefix("api/v1");
  app.set("trust proxy", config.TRUST_PROXY_HOPS === "private" ? ["loopback", "linklocal", "uniquelocal"] : config.TRUST_PROXY_HOPS);
  app.disable("x-powered-by");
  app.useBodyParser("json", { limit: "64kb" });
  app.use(helmet());
  app.use(cookieParser());
  app.use((_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => { res.setHeader("cache-control", "no-store"); next(); });
  app.enableShutdownHooks();
  // Keep idle connections open longer than the proxy does. Otherwise the proxy can
  // reuse a connection at the moment we close it, and the request fails.
  const server = app.getHttpServer() as { keepAliveTimeout: number; headersTimeout: number };
  server.keepAliveTimeout = 75_000;
  server.headersTimeout = 80_000;
}
