import {
  Err,
  Ok,
  type Result,
  type SearchAdapter,
  type SearchDocument,
  type SearchQueryParams,
  type SearchQueryResult,
  type SearchSuggestParams,
  type PluginDb,
} from "@porulle/core";
import { sql, type SQL } from "@porulle/core/drizzle";

const INDEX_BATCH_SIZE = 50;

export interface PgSearchQueryResultRow {
  [key: string]: unknown;
}

export interface PgSearchAdapterOptions {
  query?: (
    sql: string,
    params: unknown[],
  ) => Promise<{ rows: PgSearchQueryResultRow[] }>;
  tableName?: string;
  dictionary?: string;
}

type PgSearchQuery = (
  sql: string,
  params: unknown[],
) => Promise<{ rows: PgSearchQueryResultRow[] }>;

type PgSearchDatabase = {
  execute(query: SQL | string, params?: unknown[]): Promise<unknown>;
  dialect?: unknown;
};

function databaseRows(result: unknown): PgSearchQueryResultRow[] {
  if (Array.isArray(result)) return result as PgSearchQueryResultRow[];
  if (result && typeof result === "object") {
    const rows = (result as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as PgSearchQueryResultRow[];
  }
  throw new Error("Configured database execute() did not return rows.");
}

function toDatabaseQuery(query: string, params: unknown[]): SQL {
  const chunks = [];
  const placeholders = /\$(\d+)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = placeholders.exec(query)) !== null) {
    const parameterIndex = Number(match[1]) - 1;
    if (parameterIndex < 0 || parameterIndex >= params.length) {
      throw new Error(
        `Query placeholder $${match[1]} has no matching parameter.`,
      );
    }
    chunks.push(sql.raw(query.slice(cursor, match.index)));
    chunks.push(sql.param(params[parameterIndex]));
    cursor = placeholders.lastIndex;
  }

  chunks.push(sql.raw(query.slice(cursor)));
  return sql.join(chunks, sql.empty());
}

function safeIdentifier(value: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {
    throw new Error(`Invalid SQL identifier: ${value}`);
  }
  return value;
}

function parseCategories(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === "string");
      }
    } catch {
      return [];
    }
  }

  return [];
}

function parseBrands(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === "string");
      }
    } catch {
      return [];
    }
  }

  return [];
}

function parseAttributes(value: unknown): Record<string, string | string[]> {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value) as unknown;
    } catch {
      return {};
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

  const attributes: Record<string, string | string[]> = {};
  for (const [key, entry] of Object.entries(parsed)) {
    if (typeof entry === "string") {
      attributes[key] = entry;
    } else if (Array.isArray(entry) && entry.every((item) => typeof item === "string")) {
      attributes[key] = entry as string[];
    }
  }
  return attributes;
}

function toDocument(row: PgSearchQueryResultRow): SearchDocument {
  const attributes = parseAttributes(row.attributes);
  const payload = row.payload && typeof row.payload === "object"
    ? row.payload as Record<string, unknown>
    : {};
  const organizationId = typeof payload.organizationId === "string"
    ? payload.organizationId
    : undefined;
  return {
    id: String(row.id ?? ""),
    ...(organizationId ? { organizationId } : {}),
    type: String(row.type ?? ""),
    slug: String(row.slug ?? ""),
    title: String(row.title ?? ""),
    ...(row.description ? { description: String(row.description) } : {}),
    ...(row.status ? { status: String(row.status) } : {}),
    categories: parseCategories(row.categories),
    brands: parseBrands(row.brands),
    text: String(row.text ?? ""),
    ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
    ...(Object.keys(payload).length > 0 ? { payload } : {}),
  };
}

function buildWhere(
  params: SearchQueryParams,
  dictionary: string,
): { sql: string; values: unknown[] } {
  const clauses: string[] = [];
  const values: unknown[] = [];

  if (params.query.trim().length > 0) {
    values.push(params.query);
    clauses.push(`to_tsvector('${dictionary}', text) @@ plainto_tsquery('${dictionary}', $${values.length})`);
  }

  if (params.filters?.type) {
    values.push(params.filters.type);
    clauses.push(`type = $${values.length}`);
  }

  if (params.filters?.organizationId) {
    values.push(params.filters.organizationId);
    clauses.push(`payload ->> 'organizationId' = $${values.length}`);
  }

  if (params.filters?.status) {
    values.push(params.filters.status);
    clauses.push(`status = $${values.length}`);
  }

  if (params.filters?.category) {
    values.push(params.filters.category);
    clauses.push(`$${values.length} = ANY(categories)`);
  }

  if (params.filters?.brand) {
    values.push(params.filters.brand);
    clauses.push(`$${values.length} = ANY(brands)`);
  }

  for (const [name, requested] of Object.entries(params.filters?.attributes ?? {})) {
    values.push(name);
    const keyPlaceholder = `$${values.length}`;
    const requestedValues = Array.isArray(requested) ? requested : [requested];
    if (requestedValues.length === 0) {
      clauses.push("FALSE");
      continue;
    }
    const valuePlaceholders = requestedValues.map((value) => {
      values.push(value);
      return `$${values.length}`;
    });
    clauses.push(
      `EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(attributes -> ${keyPlaceholder}) = 'array' THEN attributes -> ${keyPlaceholder} ELSE jsonb_build_array(attributes ->> ${keyPlaceholder}) END) AS attribute_value WHERE attribute_value IN (${valuePlaceholders.join(", ")}))`,
    );
  }

  return {
    sql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
    values,
  };
}

/**
 * Builds a single SQL CTE query that computes every requested facet inside
 * PostgreSQL (`GROUP BY` / `LATERAL unnest` / `jsonb_array_elements_text`) so
 * Worker memory scales O(distinct facet values) instead of O(N catalog docs).
 */
function buildFacetQuery(
  table: string,
  where: { sql: string; values: unknown[] },
  requested?: string[],
): { sql: string; values: unknown[]; standardFacets: Set<string> } {
  const facets = requested && requested.length > 0 ? requested : ["type", "status", "category", "brand"];
  const values = [...where.values];
  const branches: string[] = [];
  const standardFacets = new Set<string>();

  if (facets.includes("type")) {
    standardFacets.add("type");
    branches.push(`SELECT 'type'::text AS facet, type::text AS val, COUNT(*)::int AS cnt FROM matched GROUP BY type`);
  }
  if (facets.includes("status")) {
    standardFacets.add("status");
    branches.push(`SELECT 'status'::text AS facet, COALESCE(status, 'unknown')::text AS val, COUNT(*)::int AS cnt FROM matched GROUP BY COALESCE(status, 'unknown')`);
  }
  if (facets.includes("category") || facets.includes("categories")) {
    standardFacets.add("category");
    branches.push(`SELECT 'category'::text AS facet, cat::text AS val, COUNT(*)::int AS cnt FROM matched, LATERAL unnest(categories) AS cat GROUP BY cat`);
  }
  if (facets.includes("brand") || facets.includes("brands")) {
    standardFacets.add("brand");
    branches.push(`SELECT 'brand'::text AS facet, br::text AS val, COUNT(*)::int AS cnt FROM matched, LATERAL unnest(brands) AS br GROUP BY br`);
  }

  const seenAttrs = new Set<string>();
  for (const facet of facets) {
    const attributeName = facet.startsWith("attributes.")
      ? facet.slice("attributes.".length)
      : facet;
    if (["type", "status", "category", "categories", "brand", "brands"].includes(attributeName)) continue;
    if (seenAttrs.has(attributeName)) continue;
    seenAttrs.add(attributeName);
    values.push(attributeName);
    const keyIdx = values.length;
    branches.push(
      `SELECT $${keyIdx}::text AS facet, attr_val::text AS val, COUNT(DISTINCT id)::int AS cnt ` +
      `FROM matched, LATERAL jsonb_array_elements_text(` +
      `CASE WHEN jsonb_typeof(attributes -> $${keyIdx}) = 'array' THEN attributes -> $${keyIdx} ` +
      `WHEN attributes ? $${keyIdx} AND attributes ->> $${keyIdx} IS NOT NULL THEN jsonb_build_array(attributes ->> $${keyIdx}) ` +
      `ELSE '[]'::jsonb END) AS attr_val ` +
      `GROUP BY attr_val`,
    );
  }

  if (branches.length === 0) {
    return { sql: "", values: [], standardFacets };
  }

  const query =
    `WITH matched AS (` +
    `SELECT id, type, status, categories, brands, attributes FROM ${table} ${where.sql}` +
    `) ${branches.join(" UNION ALL ")}`;

  return { sql: query, values, standardFacets };
}

export function pgSearchAdapter(
  options: PgSearchAdapterOptions = {},
): SearchAdapter {
  const table = safeIdentifier(options.tableName ?? "search_index");
  const dictionary = options.dictionary ?? "english";
  let execute: PgSearchQuery | undefined = options.query;

  function requireExecute(): PgSearchQuery {
    if (!execute) {
      throw new Error(
        "pgSearchAdapter has no way to reach the database: no `query` was supplied and init() has not run. Pass the adapter through config.search.adapter so the search module can wire it.",
      );
    }
    return execute;
  }

  return {
    providerId: "pg-search",

    init({ db }: { db: PluginDb }): void {
      if (execute) return;
      const database = db as unknown as PgSearchDatabase;
      execute = async (query, params) => ({
        rows: databaseRows(
          await (database.dialect === undefined
            ? database.execute(query, params)
            : database.execute(toDatabaseQuery(query, params))),
        ),
      });
    },

    async index(documents: SearchDocument[]): Promise<Result<void>> {
      const query = requireExecute();
      try {
        if (documents.length === 0) return Ok(undefined);

        for (let start = 0; start < documents.length; start += INDEX_BATCH_SIZE) {
          const batch = documents.slice(start, start + INDEX_BATCH_SIZE);
          const params: unknown[] = [];
          const valueTuples: string[] = [];

          for (const document of batch) {
            const base = params.length;
            params.push(
              document.id,
              document.type,
              document.slug,
              document.title,
              document.description ?? null,
              document.status ?? null,
              document.categories,
              document.brands,
              document.text,
              JSON.stringify(document.attributes ?? {}),
              JSON.stringify({
                ...(document.payload ?? {}),
                ...(document.organizationId ? { organizationId: document.organizationId } : {}),
              }),
            );
            valueTuples.push(
              `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}::jsonb, $${base + 11}::jsonb)`,
            );
          }

          await query(
            `INSERT INTO ${table} (id, type, slug, title, description, status, categories, brands, text, attributes, payload)
             VALUES ${valueTuples.join(", ")}
             ON CONFLICT (id)
             DO UPDATE SET
               type = EXCLUDED.type,
               slug = EXCLUDED.slug,
               title = EXCLUDED.title,
               description = EXCLUDED.description,
               status = EXCLUDED.status,
               categories = EXCLUDED.categories,
               brands = EXCLUDED.brands,
               text = EXCLUDED.text,
               attributes = EXCLUDED.attributes,
               payload = EXCLUDED.payload`,
            params,
          );
        }

        return Ok(undefined);
      } catch (error) {
        return Err({
          code: "PG_SEARCH_INDEX_FAILED",
          message: error instanceof Error ? error.message : "pg-search indexing failed.",
        });
      }
    },

    async remove(ids: string[]): Promise<Result<void>> {
      const query = requireExecute();
      try {
        if (ids.length === 0) return Ok(undefined);
        await query(`DELETE FROM ${table} WHERE id = ANY($1::text[])`, [ids]);
        return Ok(undefined);
      } catch (error) {
        return Err({
          code: "PG_SEARCH_DELETE_FAILED",
          message: error instanceof Error ? error.message : "pg-search delete failed.",
        });
      }
    },

    async search(params: SearchQueryParams): Promise<Result<SearchQueryResult>> {
      const query = requireExecute();
      try {
        const page = Math.max(1, params.page ?? 1);
        const limit = Math.max(1, Math.min(100, params.limit ?? 20));
        const offset = (page - 1) * limit;

        const where = buildWhere(params, dictionary);
        const scoreExpr = params.query.trim().length > 0
          ? `ts_rank(to_tsvector('${dictionary}', text), plainto_tsquery('${dictionary}', $1))`
          : "0";

        const facetSpec = buildFacetQuery(table, where, params.facets);

        const [rows, facetRows] = await Promise.all([
          query(
            `SELECT id, type, slug, title, description, status, categories, brands, text, attributes, payload, ${scoreExpr} AS score, COUNT(*) OVER()::int AS _total_count
             FROM ${table}
             ${where.sql}
             ORDER BY score DESC, title ASC
             LIMIT $${where.values.length + 1}
             OFFSET $${where.values.length + 2}`,
            [...where.values, limit, offset],
          ),
          facetSpec.sql
            ? query(facetSpec.sql, facetSpec.values)
            : Promise.resolve({ rows: [] as PgSearchQueryResultRow[] }),
        ]);

        let total: number;
        if (rows.rows.length > 0 && rows.rows[0]?._total_count !== undefined) {
          total = Number(rows.rows[0]._total_count);
        } else if (offset > 0) {
          const countRows = await query(
            `SELECT COUNT(*)::int AS total FROM ${table} ${where.sql}`,
            where.values,
          );
          total = Number(countRows.rows[0]?.total ?? 0);
        } else {
          total = rows.rows.length;
        }

        const hits = rows.rows.map((row) => ({
          id: String(row.id ?? ""),
          score: Number(row.score ?? 0),
          document: toDocument(row),
        }));

        const facets: Record<string, Record<string, number>> = {};
        for (const name of facetSpec.standardFacets) {
          facets[name] = {};
        }
        for (const row of facetRows.rows) {
          const facetName = String(row.facet ?? "");
          const val = String(row.val ?? "");
          const cnt = Number(row.cnt ?? 0);
          if (!facetName || cnt <= 0) continue;
          facets[facetName] ??= {};
          facets[facetName]![val] = cnt;
        }

        return Ok({
          hits,
          total,
          page,
          limit,
          facets,
        });
      } catch (error) {
        return Err({
          code: "PG_SEARCH_QUERY_FAILED",
          message: error instanceof Error ? error.message : "pg-search query failed.",
        });
      }
    },

    async suggest(params: SearchSuggestParams): Promise<Result<string[]>> {
      const query = requireExecute();
      try {
        const limit = Math.max(1, Math.min(25, params.limit ?? 10));
        const prefix = params.prefix.trim().toLowerCase();

        if (!prefix) return Ok([]);

        const conditions = ["LOWER(title) LIKE $1"];
        const values: unknown[] = [`${prefix}%`];

        if (params.type) {
          values.push(params.type);
          conditions.push(`type = $${values.length}`);
        }

        if (params.organizationId) {
          values.push(params.organizationId);
          conditions.push(`payload ->> 'organizationId' = $${values.length}`);
        }

        values.push(limit);

        const rows = await query(
          `SELECT DISTINCT title
           FROM ${table}
           WHERE ${conditions.join(" AND ")}
           ORDER BY title ASC
           LIMIT $${values.length}`,
          values,
        );

        return Ok(
          rows.rows
            .map((row) => String(row.title ?? ""))
            .filter(Boolean),
        );
      } catch (error) {
        return Err({
          code: "PG_SEARCH_SUGGEST_FAILED",
          message: error instanceof Error ? error.message : "pg-search suggest failed.",
        });
      }
    },
  };
}
