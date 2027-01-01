import "./src/load-env.js";
import { consoleEmailAdapter, defineConfig } from "@porulle/core";
import { postgresAdapter } from "@porulle/adapter-postgres";
import { localStorageAdapter } from "@porulle/adapter-local-storage";

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is not set. Copy .env.example to .env and configure your PostgreSQL connection string.",
  );
}

export default defineConfig({
  storeName: "Starter Store",
  version: "1.0.0",

  database: {
    provider: "postgresql",
  },
  databaseAdapter: postgresAdapter({ connectionString: DATABASE_URL }),

  storage: localStorageAdapter({
    basePath: "./.data/media",
    baseUrl: "http://localhost:4000/assets",
  }),

  email: consoleEmailAdapter(),

  auth: {
    // Resolve anonymous storefront requests to the default store so guest carts
    // and public catalog browsing work out of the box. Leaving
    // defaultOrganizationId unset lets Porulle create org_default automatically
    // in a fresh database on first boot.
    storeResolver: () => "org_default",
    requireEmailVerification: false,
    apiKeys: { enabled: true },
    trustedOrigins: ["http://localhost:4000"],
    roles: {
      owner: { permissions: ["*:*"] },
      admin: { permissions: ["*:*"] },
      manager: {
        permissions: [
          "catalog:create",
          "catalog:update",
          "catalog:delete",
          "catalog:read",
          "inventory:read",
          "inventory:adjust",
          "orders:read",
          "orders:update",
          "cart:create",
          "cart:update",
          "customers:read:self",
          "customers:update:self",
        ],
      },
      customer: {
        permissions: [
          "catalog:read",
          "cart:create",
          "cart:read",
          "cart:update",
          "orders:create",
          "orders:read:own",
          "customers:read:self",
          "customers:update:self",
        ],
      },
      ai_agent: {
        permissions: [
          "catalog:read",
          "catalog:create",
          "inventory:read",
          "inventory:adjust",
          "orders:read",
          "cart:create",
          "cart:update",
        ],
      },
    },
  },

  entities: {
    product: {
      fields: [{ name: "weight", type: "number", unit: "grams" }],
      variants: { enabled: true, optionTypes: ["size", "color"] },
      fulfillment: "physical",
    },
  },
});
