import { outreachColumns } from "../../src/shared/outreach/entities.js";
import { OutreachError } from "./validation.js";
export class OutreachRepository {
  constructor(
    public db: any,
    public actor: string,
  ) {}
  async settings() {
    const r = await this.db
      .from("outreach_settings")
      .select("id,key,type,value,updated_at")
      .order("key");
    this.check(r);
    return Object.fromEntries(r.data.map((s: any) => [s.key, s]));
  }
  check(result: any) {
    if (result.error)
      throw new OutreachError(
        ["23503", "23505", "23514", "22P02"].includes(result.error.code)
          ? 409
          : 503,
        "Unable to save or load outreach records. Refresh and check related records.",
      );
  }
  async list(
    table: string,
    options: {
      offset?: number;
      limit?: number;
      sort?: string;
      ascending?: boolean;
      filters?: Record<string, any>;
      search?: string;
      searchFields?: string[];
    } = {},
  ) {
    let q = this.db
      .from(table)
      .select(outreachColumns(table), { count: "exact" });
    for (const [key, value] of Object.entries(options.filters || {}))
      q = q.eq(key, value);
    if (options.search && options.searchFields?.length)
      q = q.or(
        options.searchFields
          .map((k) => `${k}.ilike.%${options.search}%`)
          .join(","),
      );
    const result = await q
      .order(options.sort || "updated_at", {
        ascending: options.ascending ?? false,
      })
      .order("id")
      .range(
        options.offset || 0,
        (options.offset || 0) + (options.limit || 100) - 1,
      );
    this.check(result);
    return { rows: result.data || [], count: result.count || 0 };
  }
  async get(table: string, id: string) {
    const r = await this.db
      .from(table)
      .select(outreachColumns(table))
      .eq("id", id)
      .maybeSingle();
    this.check(r);
    if (!r.data) throw new OutreachError(404, "Record not found.");
    return r.data;
  }
  async create(table: string, value: any) {
    const r = await this.db
      .from(table)
      .insert({ ...value, created_by: this.actor, updated_by: this.actor })
      .select(outreachColumns(table))
      .single();
    this.check(r);
    return r.data;
  }
  async update(table: string, id: string, value: any, version: string) {
    const r = await this.db
      .from(table)
      .update({ ...value, updated_by: this.actor })
      .eq("id", id)
      .eq("updated_at", version)
      .select(outreachColumns(table))
      .maybeSingle();
    this.check(r);
    if (!r.data)
      throw new OutreachError(
        409,
        "This record changed. Refresh before editing.",
      );
    return r.data;
  }
  async remove(table: string, id: string, version: string) {
    const r = await this.db.rpc("outreach_delete_record", {
      p_table: table,
      p_id: id,
      p_actor: this.actor,
      p_version: version,
    });
    this.check(r);
    if (!r.data)
      throw new OutreachError(
        409,
        "This record changed. Refresh before deleting.",
      );
  }
  async audit(action: string, module: string, recordId?: string) {
    const r = await this.db
      .from("audit_logs")
      .insert({
        user_id: this.actor,
        action: "outreach." + action,
        metadata: { module, record_id: recordId || null },
      });
    if (r.error) throw new OutreachError(503, "Audit logging unavailable.");
  }
}
