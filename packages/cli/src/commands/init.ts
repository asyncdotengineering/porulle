import { join, resolve } from "node:path";
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineCommand } from "citty";
import consola from "consola";
import { copyDir, readCliVersion, readJson, writeJson } from "../utils.js";

const currentDir = fileURLToPath(new URL(".", import.meta.url));
const bundledTemplatesDir = resolve(currentDir, "../../templates");
const VALID_TEMPLATE_NAME = /^[a-z0-9][a-z0-9_-]*$/i;

interface PackageJsonShape {
  name?: string;
  version?: string;
  [key: string]: unknown;
}

const DEP_SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

// Scaffolded projects must pin @porulle/* to the version of the CLI that
// created them: the packages are a fixed-version group, so the running CLI's
// own version is the correct, coherent target. A literal range baked into the
// template would go stale on every release.
export function pinPorulleDependencies(
  pkg: PackageJsonShape,
  version: string,
): void {
  for (const section of DEP_SECTIONS) {
    const deps = pkg[section];
    if (!deps || typeof deps !== "object") continue;
    const record = deps as Record<string, string>;
    for (const name of Object.keys(record)) {
      if (name.startsWith("@porulle/")) {
        record[name] = `^${version}`;
      }
    }
  }
}

export function listBundledTemplates(): string[] {
  if (!existsSync(bundledTemplatesDir)) return [];
  return readdirSync(bundledTemplatesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export const initCommand = defineCommand({
  meta: {
    name: "init",
    description: "Scaffold a Porulle commerce project from bundled offline templates",
  },
  args: {
    projectName: {
      type: "positional",
      description: "Project directory name",
      required: true,
    },
    template: {
      type: "string",
      default: "starter",
    },
  },
  async run({ args }) {
    const projectName = String(args.projectName);
    const templateName = String(args.template);
    const destination = resolve(process.cwd(), projectName);

    if (existsSync(destination)) {
      throw new Error(`Directory ${destination} already exists.`);
    }

    const available = listBundledTemplates();
    if (!VALID_TEMPLATE_NAME.test(templateName)) {
      throw new Error(
        `Invalid template "${templateName}". Available bundled templates: ${available.join(", ") || "(none)"}.`,
      );
    }

    const localTemplatePath = resolve(bundledTemplatesDir, templateName);
    if (!existsSync(localTemplatePath)) {
      throw new Error(
        `Unknown template "${templateName}". Available bundled templates: ${available.join(", ") || "(none)"}.`,
      );
    }

    // Templates are always bundled inside @porulle/cli — never fetched from a remote repository.
    await copyDir(localTemplatePath, destination);

    const packageJsonPath = join(destination, "package.json");
    if (existsSync(packageJsonPath)) {
      const pkg = await readJson<PackageJsonShape>(packageJsonPath);
      pkg.name = projectName;
      const cliVersion = await readCliVersion();
      if (cliVersion) {
        pinPorulleDependencies(pkg, cliVersion);
      }
      await writeJson(packageJsonPath, pkg);
    }

    consola.success(`Project created at ${destination}`);
    consola.info(`Next steps:`);
    consola.info(`  cd ${projectName}`);
    consola.info(`  cp .env.example .env`);
    consola.info(`  bun install`);
    consola.info(`  bun run db:push`);
    consola.info(`  bun run dev`);
  },
});
