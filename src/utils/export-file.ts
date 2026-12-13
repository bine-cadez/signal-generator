import fs from "node:fs";
import path from "node:path";
import { formatOpportunitiesMarkdown } from "../pipeline/runner.js";
import type { OpportunityDossier, TriangulatedCluster } from "../types.js";

/** Node-only disk writer for CLI exports (`exports/opportunities-YYYY-MM-DD.md`). */
export function writeOpportunitiesMarkdownFile(
  opportunities: OpportunityDossier[],
  clusters: TriangulatedCluster[],
  outDir = path.resolve(process.cwd(), "exports"),
): string {
  fs.mkdirSync(outDir, { recursive: true });
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filePath = path.join(outDir, `opportunities-${dateStamp}.md`);
  fs.writeFileSync(filePath, formatOpportunitiesMarkdown(opportunities, clusters, dateStamp), "utf8");
  return filePath;
}
