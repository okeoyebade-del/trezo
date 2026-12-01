import { Body, Controller, Get, HttpCode, Inject, Injectable, Patch, Post, Req, Res, UseGuards, createParamDecorator, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { challengeRequest, updateProfile, verifyRequest } from "@trezo/contracts";
import type { CookieOptions, Request, Response } from "express";
import { ZodPipe } from "../common/http.js";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import type { User } from "../database/schema.js";
import { AuthService } from "./auth.service.js";

export const SESSION_COOKIE = "trezo_session";
// The test suite logs in far more often than a person would.
const LOGIN_LIMIT = { default: { limit: () => (process.env.NODE_ENV === "test" ? 1_000_000 : 30), ttl: 60_000 } };
type AuthedRequest = Request & { user?: User };

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    request.user = await this.auth.authenticate(request.cookies?.[SESSION_COOKIE]);
    return true;
  }
}

export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext): User =>
  context.switchToHttp().getRequest<AuthedRequest>().user!);

@Controller("auth")
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private cookie(): CookieOptions {
    return { httpOnly: true, secure: this.config.NODE_ENV === "production", sameSite: "lax", path: "/" };
  }

  @Post("challenge") @HttpCode(200) @Throttle(LOGIN_LIMIT)
  challenge(@Body(new ZodPipe(challengeRequest)) body: { publicKey: string }) { return this.auth.challenge(body.publicKey); }

  @Post("verify") @HttpCode(200) @Throttle(LOGIN_LIMIT)
  async verify(@Body(new ZodPipe(verifyRequest)) body: { signedXdr: string }, @Res({ passthrough: true }) response: Response) {
    const { token, expiresAt, user } = await this.auth.verify(body.signedXdr);
    response.cookie(SESSION_COOKIE, token, { ...this.cookie(), expires: expiresAt });
    return this.auth.me(user);
  }

  @Get("me") @UseGuards(SessionGuard)
  me(@CurrentUser() user: User) { return this.auth.me(user); }

  @Patch("me") @UseGuards(SessionGuard)
  rename(@CurrentUser() user: User, @Body(new ZodPipe(updateProfile)) body: { displayName: string }) { return this.auth.rename(user, body.displayName); }

  @Post("logout") @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    await this.auth.logout(request.cookies?.[SESSION_COOKIE]);
    response.clearCookie(SESSION_COOKIE, this.cookie());
  }
}
