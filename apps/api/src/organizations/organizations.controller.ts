import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Res, UseGuards } from "@nestjs/common";
import { addMember, auditQuery, createOrganization, updateMember, type AddMember, type AuditQuery, type UpdateMember } from "@trezo/contracts";
import type { Response } from "express";
import { z } from "zod";
import { AccessService } from "../access/access.service.js";
import { AuditService } from "../audit/audit.service.js";
import { CurrentUser, SessionGuard } from "../auth/auth.http.js";
import { ZodPipe } from "../common/http.js";
import type { User } from "../database/schema.js";
import { OrganizationsService } from "./organizations.service.js";

const Id = new ZodPipe(z.uuid());
// A leading = + - or @ would run as a formula when opened in a spreadsheet.
const csv = (v: unknown): string => {
  const text = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};

@Controller("organizations")
@UseGuards(SessionGuard)
export class OrganizationsController {
  constructor(
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
  ) {}

  @Post() create(@CurrentUser() user: User, @Body(new ZodPipe(createOrganization)) body: { name: string }) { return this.organizations.create(user, body.name); }
  @Get(":id") get(@CurrentUser() user: User, @Param("id", Id) id: string) { return this.organizations.get(user, id); }
  @Get(":id/members") members(@CurrentUser() user: User, @Param("id", Id) id: string) { return this.organizations.members(user, id); }
  @Post(":id/members") add(@CurrentUser() user: User, @Param("id", Id) id: string, @Body(new ZodPipe(addMember)) body: AddMember) {
    return this.organizations.addMember(user, id, body);
  }
  @Patch(":id/members/:memberId") @HttpCode(204)
  update(@CurrentUser() user: User, @Param("id", Id) id: string, @Param("memberId", Id) memberId: string, @Body(new ZodPipe(updateMember)) body: UpdateMember) {
    return this.organizations.updateMember(user, id, memberId, body);
  }
  @Delete(":id/members/:memberId") @HttpCode(204)
  remove(@CurrentUser() user: User, @Param("id", Id) id: string, @Param("memberId", Id) memberId: string) {
    return this.organizations.removeMember(user, id, memberId);
  }

  @Get(":id/audit")
  async events(@CurrentUser() user: User, @Param("id", Id) id: string, @Query(new ZodPipe(auditQuery)) query: AuditQuery, @Res({ passthrough: true }) response: Response) {
    await this.access.requireView(user, id);
    const rows = (await this.audit.list(id, query)).map((r) => ({ seq: r.seq.toString(), at: r.createdAt.toISOString(), type: r.type, actor: r.actorKey,
      source: r.source, treasuryId: r.treasuryId, proposalId: r.proposalId, envelopeId: r.envelopeId, data: r.data, hash: r.hash }));
    if (query.format === "json") return { events: rows };
    const columns = ["seq", "at", "type", "actor", "source", "treasuryId", "proposalId", "envelopeId", "data", "hash"] as const;
    response.setHeader("content-disposition", 'attachment; filename="trezo-audit.csv"');
    response.type("text/csv");
    return [columns.join(","), ...rows.map((r) => columns.map((c) => csv(r[c])).join(","))].join("\n");
  }

  @Get(":id/audit/verify")
  async verify(@CurrentUser() user: User, @Param("id", Id) id: string) {
    await this.access.requireView(user, id);
    return this.audit.verify(id);
  }
}
