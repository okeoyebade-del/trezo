import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { ApiModule } from "./app.module.js";
import { configureApp } from "./bootstrap.js";
import { loadConfig } from "./config/config.js";

const config = loadConfig();
const app = await NestFactory.create<NestExpressApplication>(ApiModule.with(config));
configureApp(app, config);
await app.listen(config.PORT);
