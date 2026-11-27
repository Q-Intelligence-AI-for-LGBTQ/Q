import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
export const ids = {
  admin: "11111111-1111-4111-8111-111111111111",
  outreach: "22222222-2222-4222-8222-222222222222",
  customer: "33333333-3333-4333-8333-333333333333",
  staff: "44444444-4444-4444-8444-444444444444",
  social: "55555555-5555-4555-8555-555555555555",
};
export async function outreachTestDb() {
  const pg = new PGlite();
  await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create table auth.users(id uuid primary key,email text);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create table profiles(id uuid primary key references auth.users,role text,staff_permissions text[] default '{}',preferred_name text,phone text,company text,crm_status text,crm_owner_id uuid, constraint profiles_role_check check(role in ('user','beta_tester','staff','partner_admin','social_media_manager')));
 create function is_staff() returns boolean language sql as $$select role in ('staff','partner_admin') from profiles where id=auth.uid()$$;
 create table audit_logs(id uuid default gen_random_uuid(),user_id uuid references auth.users,action text,metadata jsonb,timestamp timestamptz default now());
 create table security_events(actor_id uuid,action text,outcome text,request_id text,metadata jsonb);
 grant usage on schema public,auth to authenticated,service_role;
 grant all on all tables in schema public to service_role;
 create table subscriptions(id uuid default gen_random_uuid(),user_id uuid,amount numeric);
 alter table subscriptions enable row level security;
 grant select,insert,update,delete on subscriptions to authenticated;
 create policy own_finances on subscriptions for all to authenticated using (user_id=auth.uid()) with check(user_id=auth.uid());`);
  for (const [name, id] of Object.entries(ids)) {
    await pg.query("insert into auth.users values($1,$2)", [
      id,
      name + "@example.test",
    ]);
    await pg.query(
      "insert into profiles(id,role,preferred_name,crm_status) values($1,$2,$3,$4)",
      [
        id,
        name === "admin"
          ? "partner_admin"
          : name === "customer"
            ? "user"
            : name === "social"
              ? "social_media_manager"
              : name === "outreach"
                ? "user"
                : name,
        name,
        "customer",
      ],
    );
  }
  await pg.query(
    "insert into subscriptions(user_id,amount) values ($1,99),($2,199)",
    [ids.outreach, ids.customer],
  );
  await pg.exec(
    readFileSync(
      new URL(
        "../supabase/migrations/20261127150000_outreach_management.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await pg.query("update profiles set role='outreach' where id=$1", [
    ids.outreach,
  ]);
  await pg.exec(
    readFileSync(
      new URL(
        "../supabase/migrations/20261127150001_outreach_seed.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  return pg;
}
// A minimal SQL adapter drives the real repositories/router against PostgreSQL in tests.
const identifier = (s: string) => {
  if (!/^[a-z_][a-z_0-9]*$/.test(s)) throw Error("Unsafe SQL identifier");
  return '"' + s + '"';
};
export function sqlAdapter(pg: PGlite) {
  class Query {
    mode = "select";
    fields = "*";
    filters: { key: string; value: any }[] = [];
    orders: string[] = [];
    offset = 0;
    limit = 100000;
    value: any;
    one = false;
    count = false;
    conflict = "";
    search = "";
    constructor(public table: string) {}
    select(fields = "*", opts?: any) {
      this.fields = fields;
      this.count = !!opts?.count;
      return this;
    }
    eq(key: string, value: any) {
      this.filters.push({ key, value });
      return this;
    }
    order(key: string, opts?: any) {
      this.orders.push(
        identifier(key) + (opts?.ascending === false ? " desc" : " asc"),
      );
      return this;
    }
    range(a: number, b: number) {
      this.offset = a;
      this.limit = b - a + 1;
      return this;
    }
    limitRows(n: number) {
      this.limit = n;
      return this;
    }
    insert(value: any) {
      this.mode = "insert";
      this.value = value;
      return this;
    }
    upsert(value: any, opts?: any) {
      this.mode = "insert";
      this.value = value;
      this.conflict = opts.onConflict;
      return this;
    }
    update(value: any) {
      this.mode = "update";
      this.value = value;
      return this;
    }
    maybeSingle() {
      this.one = true;
      return this;
    }
    single() {
      this.one = true;
      return this;
    }
    or(search: string) {
      this.search = search;
      return this;
    }
    async execute() {
      try {
        const params: any[] = [];
        const bind = (v: any) => {
          params.push(
            typeof v === "object" && v !== null ? JSON.stringify(v) : v,
          );
          return "$" + params.length;
        };
        const where = () => {
          const clauses = this.filters.map(
            (f) => identifier(f.key) + "=" + bind(f.value),
          );
          if (this.search)
            clauses.push(
              "(" +
                this.search
                  .split(",")
                  .map((part) => {
                    const [key, , ...value] = part.split(".");
                    return identifier(key) + " ilike " + bind(value.join("."));
                  })
                  .join(" or ") +
                ")",
            );
          return clauses.length ? " where " + clauses.join(" and ") : "";
        };
        const fields =
          this.fields === "*"
            ? "*"
            : this.fields.split(",").map(identifier).join(",");
        let sql = "";
        let count = 0;
        if (this.mode === "select") {
          const clause = where();
          if (this.count)
            count = Number(
              (
                await pg.query<any>(
                  "select count(*) as n from " +
                    identifier(this.table) +
                    clause,
                  params,
                )
              ).rows[0].n,
            );
          sql =
            "select " +
            fields +
            " from " +
            identifier(this.table) +
            clause +
            (this.orders.length ? " order by " + this.orders.join(",") : "") +
            " limit " +
            this.limit +
            " offset " +
            this.offset;
        } else if (this.mode === "insert") {
          const keys = Object.keys(this.value);
          sql =
            "insert into " +
            identifier(this.table) +
            "(" +
            keys.map(identifier).join(",") +
            ") values(" +
            keys.map((k) => bind(this.value[k])).join(",") +
            ")";
          if (this.conflict)
            sql +=
              " on conflict(" +
              identifier(this.conflict) +
              ") do update set " +
              keys
                .filter((k) => k !== this.conflict)
                .map((k) => identifier(k) + "=excluded." + identifier(k))
                .join(",");
          sql += " returning " + fields;
        } else {
          sql =
            "update " +
            identifier(this.table) +
            " set " +
            Object.keys(this.value)
              .map((k) => identifier(k) + "=" + bind(this.value[k]))
              .join(",") +
            where() +
            " returning " +
            fields;
        }
        const r = await pg.query(sql, params);
        const rows = JSON.parse(JSON.stringify(r.rows));
        return { data: this.one ? rows[0] || null : rows, error: null, count };
      } catch (e) {
        return {
          data: null,
          error: { code: (e as any).code, message: (e as Error).message },
        };
      }
    }
    then(resolve: any, reject: any) {
      return this.execute().then(resolve, reject);
    }
  }
  return {
    from: (table: string) => new Query(table),
    rpc: async (name: string, params: any) => {
      try {
        const keys = Object.keys(params);
        const r = await pg.query<any>(
          "select " +
            identifier(name) +
            "(" +
            keys.map((k, i) => identifier(k) + "=> $" + (i + 1)).join(",") +
            ") as result",
          keys.map((k) =>
            typeof params[k] === "object"
              ? JSON.stringify(params[k])
              : params[k],
          ),
        );
        return { data: r.rows[0].result, error: null };
      } catch (e) {
        return {
          data: null,
          error: { message: (e as Error).message, code: (e as any).code },
        };
      }
    },
  };
}
