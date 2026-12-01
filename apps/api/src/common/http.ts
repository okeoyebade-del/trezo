import {
  Catch, HttpException, Inject, Injectable, Logger, type ArgumentsHost, type CanActivate, type ExceptionFilter,
  type ExecutionContext, type PipeTransform,
} from "@nestjs/common";
import { TransitionError } from "@trezo/core";
import { EnvelopeError, HorizonUnavailableError } from "@trezo/stellar";
import type { Request, Response } from "express";
import type { z } from "zod";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { AppError, type ErrorCode } from "./errors.js";

export class ZodPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.infer<T> {
    const parsed = this.schema.safeParse(value);
    if (parsed.success) return parsed.data;
    throw new AppError("VALIDATION_FAILED", "Some fields are not valid",
      parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
  }
}

/** Blocks cross-site writes. Browsers always send Origin on these methods. */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return true;
    if (request.headers.origin === this.config.PUBLIC_WEB_ORIGIN) return true;
    throw new AppError("BAD_ORIGIN", "Request came from an unexpected origin");
  }
}

@Catch()
export class AppErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger("Http");

  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const mapped = this.map(error);
    if (mapped.status >= 500 && mapped.code === "INTERNAL") {
      this.logger.error(error instanceof Error ? error.stack : String(error));
    }
    if (!response.headersSent) {
      response.status(mapped.status).json({ code: mapped.code, message: mapped.message, details: mapped.details });
    }
  }

  private map(error: unknown): AppError {
    if (error instanceof AppError) return error;
    if (error instanceof HorizonUnavailableError) {
      return new AppError("HORIZON_UNAVAILABLE", "Stellar cannot be reached right now. Nothing was changed on-chain by this check.");
    }
    if (error instanceof EnvelopeError) {
      const code: ErrorCode = error.reason === "MISMATCH" ? "TRANSACTION_MISMATCH"
        : error.reason === "INVALID_SIGNATURE" ? "SIGNATURE_INVALID" : "VALIDATION_FAILED";
      return new AppError(code, error.message);
    }
    if (error instanceof TransitionError) return new AppError("INVALID_STATE", error.message);
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const code: ErrorCode = status === 404 ? "NOT_FOUND" : status === 429 ? "TOO_MANY_REQUESTS" : status < 500 ? "VALIDATION_FAILED" : "INTERNAL";
      return new AppError(code, code === "INTERNAL" ? "Something went wrong" : error.message);
    }
    return new AppError("INTERNAL", "Something went wrong");
  }
}
