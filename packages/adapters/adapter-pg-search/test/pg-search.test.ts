import { describe, expect, it } from "vitest";
import type { PluginDb } from "@porulle/core";
import { pgSearchAdapter } from "../src/index.js";

describe("adapter-pg-search", () => {
  it("explains how to configure database access when used before init", async () => {
    const adapter = pgSearchAdapter();

    await expect(adapter.remove(["ent_before_init"])).rejects.toThrow(
      "no `query` was supplied and init() has not run",
    );
  });

  it("uses the configured database after init when no query callback is supplied", async () => {
    const statements: unknown[] = [];
    const db = {
      dialect: {},
      async execute(query: unknown): Promise<Record<string, unknown>[]> {
        statements.push(query);
        return [];
      },
    } as unknown as PluginDb;

    const adapter = pgSearchAdapter();
    adapter.init?.({ db });

    const indexed = await adapter.index([
      {
        id: "ent_default_db",
        type: "product",
        slug: "default-db",
        title: "Default DB",
        categories: [],
        brands: [],
        text: "Default DB",
      },
    ]);

    expect(indexed.ok).toBe(true);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toHaveProperty("getSQL");
  });

  it("keeps a supplied query callback ahead of the configured database", async () => {
    const suppliedCalls: string[] = [];
    const databaseCalls: unknown[] = [];
    const db = {
      async execute(query: unknown): Promise<Record<string, unknown>[]> {
        databaseCalls.push(query);
        return [];
      },
    } as unknown as PluginDb;

    const adapter = pgSearchAdapter({
      async query(sql) {
        suppliedCalls.push(sql);
        return { rows: [] };
      },
    });
    adapter.init?.({ db });

    const removed = await adapter.remove(["ent_supplied_query"]);

    expect(removed.ok).toBe(true);
    expect(suppliedCalls).toHaveLength(1);
    expect(databaseCalls).toHaveLength(0);
  });

  it("builds SQL for index/search/suggest/remove flows", async () => {
    const statements: Array<{ sql: string; params: unknown[] }> = [];

    const adapter = pgSearchAdapter({
      async query(sql, params) {
        statements.push({ sql, params });

        if (sql.includes("WITH matched AS")) {
          return {
            rows: [
              { facet: "type", val: "product", cnt: 1 },
              { facet: "category", val: "jackets", cnt: 1 },
              { facet: "brand", val: "acme", cnt: 1 },
            ],
          };
        }

        if (sql.includes("SELECT id, type, slug") && sql.includes("AS score")) {
          return {
            rows: [
              {
                id: "ent_1",
                type: "product",
                slug: "trail-jacket",
                title: "Trail Jacket",
                description: "Waterproof",
                status: "active",
                categories: ["jackets"],
                brands: ["acme"],
                text: "Trail Jacket Waterproof",
                payload: { source: "seed" },
                score: 0.98,
                _total_count: 1,
              },
            ],
          };
        }

        if (sql.includes("SELECT DISTINCT title")) {
          return { rows: [{ title: "Trail Jacket" }] };
        }

        return { rows: [] };
      },
    });

    const indexed = await adapter.index([
      {
        id: "ent_1",
        type: "product",
        slug: "trail-jacket",
        title: "Trail Jacket",
        description: "Waterproof",
        status: "active",
        categories: ["jackets"],
        brands: ["acme"],
        text: "Trail Jacket Waterproof",
        payload: { source: "seed" },
      },
    ]);
    expect(indexed.ok).toBe(true);

    const searched = await adapter.search({
      query: "trail",
      filters: { type: "product", category: "jackets", brand: "acme" },
      page: 1,
      limit: 20,
      facets: ["type", "category", "brand"],
    });

    expect(searched.ok).toBe(true);
    if (!searched.ok) return;
    expect(searched.value.total).toBe(1);
    expect(searched.value.hits[0]?.document.title).toBe("Trail Jacket");
    expect(searched.value.facets.type?.product).toBe(1);
    expect(searched.value.facets.category?.jackets).toBe(1);
    expect(searched.value.facets.brand?.acme).toBe(1);

    const suggested = await adapter.suggest({ prefix: "tr", type: "product", limit: 5 });
    expect(suggested.ok).toBe(true);
    if (!suggested.ok) return;
    expect(suggested.value).toEqual(["Trail Jacket"]);

    const removed = await adapter.remove(["ent_1"]);
    expect(removed.ok).toBe(true);

    expect(statements.some((statement) => statement.sql.includes("INSERT INTO search_index"))).toBe(true);
    expect(statements.some((statement) => statement.sql.includes("plainto_tsquery"))).toBe(true);
    expect(statements.some((statement) => statement.sql.includes("WITH matched AS"))).toBe(true);
    expect(statements.some((statement) => statement.sql.includes("DELETE FROM search_index"))).toBe(true);
    // Ensure no unbounded full-catalog SELECT without LIMIT is issued
    expect(
      statements.some(
        (statement) =>
          statement.sql.includes("SELECT id, type, slug") && !statement.sql.includes("LIMIT"),
      ),
    ).toBe(false);
  });

  it("applies AND-across-keys and OR-within-key attribute filters", async () => {
    const documents = new Map<string, Record<string, unknown>>();

    const matches = (sql: string, params: unknown[], document: Record<string, unknown>): boolean => {
      for (const field of ["type", "status"]) {
        const match = sql.match(new RegExp(`${field} = \\$([0-9]+)`));
        if (match && document[field] !== params[Number(match[1]) - 1]) return false;
      }

      for (const field of ["category", "brand"]) {
        const match = sql.match(new RegExp(`\\$([0-9]+) = ANY\\(${field === "category" ? "categories" : "brands"}\\)`));
        if (match) {
          const values = document[field === "category" ? "categories" : "brands"] as string[];
          if (!values.includes(String(params[Number(match[1]) - 1]))) return false;
        }
      }

      const attributes = document.attributes as Record<string, string | string[]>;
      const attributeMatches = [...sql.matchAll(/attributes -> \$([0-9]+)/g)];
      for (const attributeMatch of attributeMatches) {
        const keyIndex = Number(attributeMatch[1]) - 1;
        const key = String(params[keyIndex]);
        const values = [...sql.slice(attributeMatch.index).matchAll(/IN \(([^)]+)\)/g)][0]?.[1]
          ?.split(",")
          .map((placeholder) => params[Number(placeholder.trim().slice(1)) - 1]);
        const requested = (values ?? []).map(String);
        const actual = attributes[key];
        const actualValues = Array.isArray(actual) ? actual : actual ? [actual] : [];
        if (!requested.some((value) => actualValues.includes(value))) return false;
      }

      return true;
    };

    const adapter = pgSearchAdapter({
      async query(sql, params) {
        if (sql.includes("INSERT INTO")) {
          for (let offset = 0; offset < params.length; offset += 11) {
            documents.set(String(params[offset]), {
              id: params[offset],
              type: params[offset + 1],
              status: params[offset + 5],
              categories: params[offset + 6],
              brands: params[offset + 7],
              attributes: JSON.parse(String(params[offset + 9])),
            });
          }
          return { rows: [] };
        }

        const filterSql = sql.includes("WITH matched AS")
          ? sql.slice(0, sql.indexOf(") SELECT"))
          : sql;
        const filtered = [...documents.values()].filter((document) => matches(filterSql, params, document));
        if (sql.includes("WITH matched AS")) {
          const rows: Array<{ facet: string; val: string; cnt: number }> = [];
          for (const attr of ["material", "occasion"]) {
            if (!params.includes(attr)) continue;
            const counts = new Map<string, number>();
            for (const doc of filtered) {
              const raw = (doc.attributes as Record<string, string | string[]>)[attr];
              const vals = Array.isArray(raw) ? raw : raw ? [raw] : [];
              for (const v of new Set(vals)) counts.set(v, (counts.get(v) ?? 0) + 1);
            }
            for (const [val, cnt] of counts) rows.push({ facet: attr, val, cnt });
          }
          return { rows };
        }
        if (sql.includes("SELECT id, type, slug") && sql.includes("AS score")) {
          return {
            rows: filtered.map((document) => ({
              ...document,
              slug: document.id,
              title: document.id,
              categories: document.categories,
              brands: document.brands,
              text: document.id,
              attributes: document.attributes,
              score: 0,
              _total_count: filtered.length,
            })),
          };
        }
        return { rows: [] };
      },
    });

    await adapter.index([
      {
        id: "linen-resort",
        type: "product",
        slug: "linen-resort",
        title: "Linen Resort",
        categories: [],
        brands: [],
        text: "Linen Resort",
        attributes: { material: "linen", occasion: "resort" },
      },
      {
        id: "linen-wedding",
        type: "product",
        slug: "linen-wedding",
        title: "Linen Wedding",
        categories: [],
        brands: [],
        text: "Linen Wedding",
        attributes: { material: "linen", occasion: "wedding" },
      },
      {
        id: "cotton-wedding",
        type: "product",
        slug: "cotton-wedding",
        title: "Cotton Wedding",
        categories: [],
        brands: [],
        text: "Cotton Wedding",
        attributes: { material: "cotton", occasion: "wedding" },
      },
    ]);

    const result = await adapter.search({
      query: "",
      filters: { attributes: { material: "linen", occasion: ["resort", "wedding"] } },
      facets: ["material", "occasion"],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw result.error;
    expect(result.value.hits.map((hit) => hit.id).sort()).toEqual(["linen-resort", "linen-wedding"]);
    expect(result.value.facets).toEqual({
      material: { linen: 2 },
      occasion: { resort: 1, wedding: 1 },
    });
  });
});
