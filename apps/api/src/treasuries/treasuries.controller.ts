import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, UseGuards, createParamDecorator, type ExecutionContext } from "@nestjs/common";
import {
  addSigner, cancelRequest, createProposal, createTreasury, decisionRequest, idempotencyKey, listQuery, publicKey, setupTransaction, submitSigned,
  type AddSigner, type CreateProposal, type CreateTreasury, type DecisionRequest, type ListQuery, type SetupTransaction,
} from "@trezo/contracts";
import { z } from "zod";
import { CurrentUser, SessionGuard } from "../auth/auth.http.js";
import { ZodPipe } from "../common/http.js";
import type { User } from "../database/schema.js";
import { EnvelopesService } from "../envelopes/envelopes.service.js";
import { ExecutionService } from "../execution/execution.service.js";
import { ProposalsService } from "../proposals/proposals.service.js";
import { TreasuriesService } from "./treasuries.service.js";

const Id = new ZodPipe(z.uuid());
const Key = new ZodPipe(idempotencyKey);
const IdempotencyKey = createParamDecorator((_: unknown, context: ExecutionContext): unknown =>
  context.switchToHttp().getRequest<{ headers: Record<string, unknown> }>().headers["idempotency-key"]);
const Signed = new ZodPipe(submitSigned);

@Controller()
@UseGuards(SessionGuard)
export class TreasuriesController {
  constructor(@Inject(TreasuriesService) private readonly treasuries: TreasuriesService, @Inject(ProposalsService) private readonly proposals: ProposalsService) {}

  @Post("organizations/:id/treasuries")
  create(@CurrentUser() user: User, @Param("id", Id) id: string, @Body(new ZodPipe(createTreasury)) body: CreateTreasury) { return this.treasuries.create(user, id, body); }

  @Get("treasuries/:id") get(@CurrentUser() user: User, @Param("id", Id) id: string) { return this.treasuries.get(user, id); }
  @Post("treasuries/:id/sync") @HttpCode(200) sync(@CurrentUser() user: User, @Param("id", Id) id: string) { return this.treasuries.refresh(user, id); }
  @Post("treasuries/:id/signers") addSigner(@CurrentUser() user: User, @Param("id", Id) id: string, @Body(new ZodPipe(addSigner)) body: AddSigner) {
    return this.treasuries.addSigner(user, id, body);
  }
  @Delete("treasuries/:id/signers/:key")
  removeSigner(@CurrentUser() user: User, @Param("id", Id) id: string, @Param("key", new ZodPipe(publicKey)) key: string) { return this.treasuries.removeSigner(user, id, key); }
  @Post("treasuries/:id/setup-transaction")
  build(@CurrentUser() user: User, @Param("id", Id) id: string, @Body(new ZodPipe(setupTransaction)) body: SetupTransaction) { return this.treasuries.buildSetup(user, id, body); }
  @Post("treasuries/:id/setup-transaction/submit") @HttpCode(202)
  submit(@CurrentUser() user: User, @Param("id", Id) id: string, @Body(Signed) body: { signedXdr: string }) { return this.treasuries.submitSetup(user, id, body.signedXdr); }

  @Post("treasuries/:id/proposals")
  propose(@CurrentUser() user: User, @Param("id", Id) id: string, @IdempotencyKey(Key) key: string, @Body(new ZodPipe(createProposal)) body: CreateProposal) {
    return this.proposals.create(user, id, body, key);
  }
  @Get("treasuries/:id/proposals")
  list(@CurrentUser() user: User, @Param("id", Id) id: string, @Query(new ZodPipe(listQuery)) query: ListQuery) { return this.proposals.list(user, id, query); }
  @Get("treasuries/:id/transactions")
  transactions(@CurrentUser() user: User, @Param("id", Id) id: string) { return this.proposals.transactions(user, id, 100); }
}

@Controller("proposals")
@UseGuards(SessionGuard)
export class ProposalsController {
  constructor(@Inject(ProposalsService) private readonly proposals: ProposalsService, @Inject(EnvelopesService) private readonly envelopes: EnvelopesService) {}

  @Get(":id") get(@CurrentUser() user: User, @Param("id", Id) id: string) { return this.proposals.get(user, id); }
  @Put(":id/decision")
  decide(@CurrentUser() user: User, @Param("id", Id) id: string, @Body(new ZodPipe(decisionRequest)) body: DecisionRequest) { return this.proposals.decide(user, id, body); }
  @Post(":id/cancel") @HttpCode(200)
  cancel(@CurrentUser() user: User, @Param("id", Id) id: string, @Body(new ZodPipe(cancelRequest)) body: { reason: string }) { return this.proposals.cancel(user, id, body.reason); }
  @Post(":id/duplicate")
  duplicate(@CurrentUser() user: User, @Param("id", Id) id: string, @IdempotencyKey(Key) key: string) { return this.proposals.duplicate(user, id, key); }
  @Post(":id/envelope") @HttpCode(200) build(@CurrentUser() user: User, @Param("id", Id) id: string) { return this.envelopes.build(user, id); }
}

@Controller("envelopes")
@UseGuards(SessionGuard)
export class EnvelopesController {
  constructor(@Inject(EnvelopesService) private readonly envelopes: EnvelopesService, @Inject(ExecutionService) private readonly execution: ExecutionService) {}

  @Get(":id") get(@CurrentUser() user: User, @Param("id", Id) id: string) { return this.envelopes.get(user, id); }
  @Post(":id/signatures") @HttpCode(200)
  sign(@CurrentUser() user: User, @Param("id", Id) id: string, @Body(Signed) body: { signedXdr: string }) { return this.envelopes.addSignature(user, id, body.signedXdr); }
  @Post(":id/execute") @HttpCode(200) execute(@CurrentUser() user: User, @Param("id", Id) id: string) { return this.execution.execute(user, id); }
}
