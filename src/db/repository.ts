import type {
  CollectorRunRecord,
  CollectorRunResult,
  OpportunityDossier,
  PillarId,
  RawItemInput,
  RawItemRecord,
  SignalAtomInput,
  SignalAtomRecord,
  SignalVector,
  TriangulatedCluster,
  WatchTarget,
} from "../types.js";
import type { SqlDriver, SqlParam, SqlStatement } from "./driver.js";

export type StoredJobKind = "collect" | "analyze" | "pipeline" | "cron_pipeline";
export type StoredJobStatus = "running" | "completed" | "failed";
export type StoredJobPhase = "queued" | "collecting" | "extracting" | "triangulating" | "synthesizing" | "done";

export interface StoredJobRecord {
  id: string;
  kind: StoredJobKind;
  status: StoredJobStatus;
  phase: StoredJobPhase;
  startedAt: string;
  finishedAt: string | null;
  summary: string | null;
  error: string | null;
  report: unknown;
  workflowId?: string | null;
}

export class SignalRepository {
  constructor(private readonly db: SqlDriver) {}

  async insertRawItems(items: RawItemInput[]): Promise<number> {
    if (items.length === 0) return 0;
    const sql = `
      INSERT OR IGNORE INTO raw_items (
        source, external_id, pillar, default_vectors, title, body, url,
        author, published_at, engagement_score, industry_hint, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const statements: SqlStatement[] = items.map((item) => ({
      sql,
      params: [
        item.source,
        item.externalId,
        item.pillar,
        JSON.stringify(item.defaultVectors),
        item.title.slice(0, 600),
        item.body.slice(0, 8000),
        item.url,
        item.author ?? null,
        item.publishedAt ?? new Date().toISOString(),
        item.engagementScore ?? 0,
        item.industryHint ?? null,
        JSON.stringify(item.metadata ?? {}),
      ],
    }));
    const results = await this.db.batch(statements);
    return results.reduce((sum, r) => sum + (r.changes > 0 ? 1 : 0), 0);
  }

  async getUnprocessedRawItems(limit = 300): Promise<RawItemRecord[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT * FROM raw_items
       WHERE processed = 0
       ORDER BY engagement_score DESC, collected_at DESC
       LIMIT ?`,
      [limit],
    );
    return rows.map(mapRawItem);
  }

  /**
   * Mark raw items whose current atom was extracted heuristically as unprocessed again so they can
   * be upgraded to LLM atoms on demand (`npm run extract -- --reextract-heuristic`).
   */
  async requeueHeuristicAtomsForReextract(limit?: number): Promise<number> {
    if (limit !== undefined) {
      const res = await this.db.run(
        `UPDATE raw_items
         SET processed = 0
         WHERE id IN (
           SELECT r.id
           FROM raw_items r
           INNER JOIN signal_atoms a ON a.raw_item_id = r.id
           WHERE a.extraction_mode = 'heuristic' AND r.processed = 1
           ORDER BY r.engagement_score DESC, r.collected_at DESC
           LIMIT ?
         )`,
        [Math.max(1, Math.floor(limit))],
      );
      return res.changes;
    }
    const res = await this.db.run(
      `UPDATE raw_items
       SET processed = 0
       WHERE processed = 1
         AND id IN (SELECT raw_item_id FROM signal_atoms WHERE extraction_mode = 'heuristic')`,
    );
    return res.changes;
  }

  async markRawItemsProcessed(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db.batch(
      ids.map((id) => ({
        sql: "UPDATE raw_items SET processed = 1 WHERE id = ?",
        params: [id],
      })),
    );
  }

  async upsertSignalAtoms(atoms: SignalAtomInput[]): Promise<number> {
    if (atoms.length === 0) return 0;
    const sql = `
      INSERT OR REPLACE INTO signal_atoms (
        raw_item_id, source, pillar, signal_vector, summary, quote_evidence,
        persona_icp, industry, business_model_fit, incumbent_or_tool,
        keywords_json, urgency_score, confidence, source_url, published_at, extraction_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const statements: SqlStatement[] = atoms.map((a) => ({
      sql,
      params: [
        a.rawItemId,
        a.source,
        a.pillar,
        a.signalVector,
        a.summary,
        a.quoteEvidence,
        a.personaIcp,
        a.industry,
        a.businessModelFit,
        a.incumbentOrTool,
        JSON.stringify(a.keywords),
        Math.max(1, Math.min(5, Math.round(a.urgencyScore))),
        Math.max(0, Math.min(1, a.confidence)),
        a.sourceUrl,
        a.publishedAt,
        a.extractionMode,
      ],
    }));
    await this.db.batch(statements);
    return atoms.length;
  }

  async listSignalAtoms(filters?: {
    pillar?: string;
    vector?: string;
    industry?: string;
    q?: string;
    limit?: number;
  }): Promise<SignalAtomRecord[]> {
    const clauses: string[] = [];
    const params: SqlParam[] = [];

    if (filters?.pillar) {
      clauses.push("pillar = ?");
      params.push(filters.pillar);
    }
    if (filters?.vector) {
      clauses.push("signal_vector = ?");
      params.push(filters.vector);
    }
    if (filters?.industry) {
      clauses.push("industry = ?");
      params.push(filters.industry);
    }
    if (filters?.q) {
      clauses.push("(summary LIKE ? OR quote_evidence LIKE ? OR keywords_json LIKE ? OR incumbent_or_tool LIKE ?)");
      const like = `%${filters.q}%`;
      params.push(like, like, like, like);
    }

    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = filters?.limit ?? 250;
    params.push(limit);

    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT * FROM signal_atoms
       ${where}
       ORDER BY urgency_score DESC, created_at DESC
       LIMIT ?`,
      params,
    );
    return rows.map(mapAtom);
  }

  async getAtomsByIds(ids: number[]): Promise<SignalAtomRecord[]> {
    if (ids.length === 0) return [];
    const results: SignalAtomRecord[] = [];
    // Chunk below D1's 100 bound-parameter limit per statement
    for (let i = 0; i < ids.length; i += 80) {
      const slice = ids.slice(i, i + 80);
      const placeholders = slice.map(() => "?").join(",");
      const rows = await this.db.all<Record<string, unknown>>(
        `SELECT * FROM signal_atoms WHERE id IN (${placeholders})`,
        slice,
      );
      results.push(...rows.map(mapAtom));
    }
    return results;
  }

  async replaceClusters(
    clusters: Array<Omit<TriangulatedCluster, "id" | "createdAt" | "updatedAt" | "atoms">>,
  ): Promise<TriangulatedCluster[]> {
    const statements: SqlStatement[] = [{ sql: "DELETE FROM clusters" }];
    const insertSql = `
      INSERT INTO clusters (
        slug, title, theme_summary, industries_json, pillars_json, vectors_json,
        pillar_count, vector_count, atom_count, triangulation_score, top_keywords_json, atom_ids_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const c of clusters) {
      statements.push({
        sql: insertSql,
        params: [
          c.slug,
          c.title,
          c.themeSummary,
          JSON.stringify(c.industries),
          JSON.stringify(c.pillars),
          JSON.stringify(c.vectors),
          c.pillarCount,
          c.vectorCount,
          c.atomCount,
          c.triangulationScore,
          JSON.stringify(c.topKeywords),
          JSON.stringify(c.atomIds),
        ],
      });
    }
    await this.db.batch(statements);
    return this.listClusters(50);
  }

  async listClusters(limit = 30, includeAtoms = false): Promise<TriangulatedCluster[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      "SELECT * FROM clusters ORDER BY triangulation_score DESC, atom_count DESC LIMIT ?",
      [limit],
    );
    const clusters = rows.map(mapCluster);
    if (!includeAtoms || clusters.length === 0) return clusters;

    // Fetch all referenced atoms in bulk instead of N+1 queries (big win on D1)
    const uniqueIds = [...new Set(clusters.flatMap((c) => c.atomIds))];
    const allAtoms = await this.getAtomsByIds(uniqueIds);
    const byId = new Map(allAtoms.map((a) => [a.id, a]));
    for (const cluster of clusters) {
      cluster.atoms = cluster.atomIds.map((id) => byId.get(id)).filter((a): a is SignalAtomRecord => Boolean(a));
    }
    return clusters;
  }

  async saveOpportunities(
    dossiers: Array<Omit<OpportunityDossier, "id" | "createdAt">>,
    replaceExisting = true,
  ): Promise<OpportunityDossier[]> {
    const statements: SqlStatement[] = [];
    if (replaceExisting) {
      statements.push({ sql: "DELETE FROM opportunities" });
    }
    const insertSql = `
      INSERT INTO opportunities (
        cluster_id, title, business_type, one_liner, problem_thesis,
        why_now_trigger, willingness_to_pay_proof, target_customer,
        proposed_wedge_mvp, monetization_model, distribution_channel,
        saturation_check, devils_advocate_risks_json, evidence_links_json,
        conviction_score, synthesis_mode, prompt_pack
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    for (const d of dossiers) {
      statements.push({
        sql: insertSql,
        params: [
          d.clusterId,
          d.title,
          d.businessType,
          d.oneLiner,
          d.problemThesis,
          d.whyNowTrigger,
          d.willingnessToPayProof,
          d.targetCustomer,
          d.proposedWedgeMvp,
          d.monetizationModel,
          d.distributionChannel,
          d.saturationCheck,
          JSON.stringify(d.devilsAdvocateRisks),
          JSON.stringify(d.evidenceLinks),
          Math.max(0, Math.min(100, Math.round(d.convictionScore))),
          d.synthesisMode,
          d.promptPack,
        ],
      });
    }
    if (statements.length > 0) {
      await this.db.batch(statements);
    }
    return this.listOpportunities(50);
  }

  async listOpportunities(limit = 30): Promise<OpportunityDossier[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      "SELECT * FROM opportunities ORDER BY conviction_score DESC, created_at DESC LIMIT ?",
      [limit],
    );
    return rows.map(mapOpportunity);
  }

  async logCollectorRun(run: CollectorRunResult): Promise<void> {
    await this.db.run(
      `INSERT INTO collector_runs (collector_id, pillar, status, fetched, inserted, duration_ms, message)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        run.collectorId,
        run.pillar,
        run.status,
        run.fetched,
        run.inserted,
        run.durationMs,
        run.message ?? null,
      ],
    );
  }

  async getLatestCollectorRuns(): Promise<CollectorRunRecord[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT r.* FROM collector_runs r
       INNER JOIN (
         SELECT collector_id, MAX(id) AS max_id
         FROM collector_runs
         GROUP BY collector_id
       ) latest ON r.id = latest.max_id
       ORDER BY r.pillar ASC, r.collector_id ASC`,
    );
    return rows.map((r) => ({
      id: Number(r.id),
      collectorId: String(r.collector_id),
      pillar: String(r.pillar) as PillarId,
      status: String(r.status) as CollectorRunRecord["status"],
      fetched: Number(r.fetched),
      inserted: Number(r.inserted),
      durationMs: Number(r.duration_ms),
      message: r.message ? String(r.message) : undefined,
      startedAt: String(r.started_at),
    }));
  }

  async ensureWatchTargets(defaults: Array<{ kind: WatchTarget["kind"]; label: string; target: string }>): Promise<void> {
    if (defaults.length === 0) return;
    await this.db.batch(
      defaults.map((d) => ({
        sql: "INSERT OR IGNORE INTO watch_targets (kind, label, target, enabled) VALUES (?, ?, ?, 1)",
        params: [d.kind, d.label, d.target],
      })),
    );
  }

  async listWatchTargets(kind?: WatchTarget["kind"]): Promise<WatchTarget[]> {
    const rows = kind
      ? await this.db.all<Record<string, unknown>>(
          "SELECT * FROM watch_targets WHERE kind = ? AND enabled = 1 ORDER BY id ASC",
          [kind],
        )
      : await this.db.all<Record<string, unknown>>("SELECT * FROM watch_targets ORDER BY kind ASC, id ASC");
    return rows.map(mapWatchTarget);
  }

  async addWatchTarget(kind: WatchTarget["kind"], label: string, target: string): Promise<WatchTarget> {
    await this.db.run(
      "INSERT OR REPLACE INTO watch_targets (kind, label, target, enabled) VALUES (?, ?, ?, 1)",
      [kind, label, target],
    );
    const row = await this.db.get<Record<string, unknown>>(
      "SELECT * FROM watch_targets WHERE target = ?",
      [target],
    );
    return mapWatchTarget(row!);
  }

  async deleteWatchTarget(id: number): Promise<boolean> {
    const res = await this.db.run("DELETE FROM watch_targets WHERE id = ?", [id]);
    return res.changes > 0;
  }

  async updateWatchSnapshot(id: number, hash: string, snapshot: string): Promise<void> {
    await this.db.run(
      `UPDATE watch_targets
       SET last_hash = ?, last_snapshot = ?, last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
      [hash, snapshot.slice(0, 6000), id],
    );
  }

  // ---------------------------------------------------------------------------
  // Durable pipeline job tracking (shared across Cloudflare Workers & Node)
  // ---------------------------------------------------------------------------

  async createJob(job: StoredJobRecord): Promise<StoredJobRecord> {
    await this.db.run(
      `INSERT INTO pipeline_jobs (
        id, kind, status, phase, started_at, finished_at, summary, error, report_json, workflow_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        job.id,
        job.kind,
        job.status,
        job.phase,
        job.startedAt,
        job.finishedAt,
        job.summary,
        job.error,
        job.report !== null && job.report !== undefined ? JSON.stringify(job.report) : null,
        job.workflowId ?? null,
      ],
    );
    return { ...job };
  }

  async updateJob(
    id: string,
    patch: Partial<Pick<StoredJobRecord, "status" | "phase" | "finishedAt" | "summary" | "error" | "report" | "workflowId">>,
  ): Promise<void> {
    const sets: string[] = ["updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"];
    const params: SqlParam[] = [];
    if (patch.status !== undefined) {
      sets.push("status = ?");
      params.push(patch.status);
    }
    if (patch.phase !== undefined) {
      sets.push("phase = ?");
      params.push(patch.phase);
    }
    if (patch.finishedAt !== undefined) {
      sets.push("finished_at = ?");
      params.push(patch.finishedAt);
    }
    if (patch.summary !== undefined) {
      sets.push("summary = ?");
      params.push(patch.summary);
    }
    if (patch.error !== undefined) {
      sets.push("error = ?");
      params.push(patch.error);
    }
    if (patch.report !== undefined) {
      sets.push("report_json = ?");
      params.push(patch.report !== null ? JSON.stringify(patch.report) : null);
    }
    if (patch.workflowId !== undefined) {
      sets.push("workflow_id = ?");
      params.push(patch.workflowId);
    }
    params.push(id);
    await this.db.run(`UPDATE pipeline_jobs SET ${sets.join(", ")} WHERE id = ?`, params);
  }

  async getJob(id: string): Promise<StoredJobRecord | undefined> {
    const row = await this.db.get<Record<string, unknown>>("SELECT * FROM pipeline_jobs WHERE id = ?", [id]);
    return row ? mapJob(row) : undefined;
  }

  async getJobSnapshot(): Promise<{ currentJob: StoredJobRecord | null; lastJob: StoredJobRecord | null }> {
    const [runningRow, finishedRow] = await Promise.all([
      this.db.get<Record<string, unknown>>(
        "SELECT * FROM pipeline_jobs WHERE status = 'running' ORDER BY started_at DESC LIMIT 1",
      ),
      this.db.get<Record<string, unknown>>(
        "SELECT * FROM pipeline_jobs WHERE status IN ('completed', 'failed') ORDER BY COALESCE(finished_at, started_at) DESC LIMIT 1",
      ),
    ]);
    return {
      currentJob: runningRow ? mapJob(runningRow) : null,
      lastJob: finishedRow ? mapJob(finishedRow) : null,
    };
  }

  async getOverviewStats() {
    const [
      totalRawRow,
      unprocessedRawRow,
      totalAtomsRow,
      totalClustersRow,
      totalOpportunitiesRow,
      byPillar,
      byVector,
      byIndustry,
      recentSources,
    ] = await Promise.all([
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM raw_items"),
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM raw_items WHERE processed = 0"),
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM signal_atoms"),
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM clusters"),
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM opportunities"),
      this.db.all<{ pillar: PillarId; count: number }>(
        "SELECT pillar, COUNT(*) AS count FROM raw_items GROUP BY pillar ORDER BY pillar ASC",
      ),
      this.db.all<{ vector: SignalVector; count: number }>(
        "SELECT signal_vector AS vector, COUNT(*) AS count FROM signal_atoms GROUP BY signal_vector",
      ),
      this.db.all<{ industry: string; count: number }>(
        "SELECT industry, COUNT(*) AS count FROM signal_atoms GROUP BY industry ORDER BY count DESC LIMIT 15",
      ),
      this.db.all<{ source: string; pillar: PillarId; count: number; last_collected: string }>(
        "SELECT source, pillar, COUNT(*) AS count, MAX(collected_at) AS last_collected FROM raw_items GROUP BY source, pillar ORDER BY count DESC",
      ),
    ]);

    return {
      totals: {
        rawItems: Number(totalRawRow?.c ?? 0),
        unprocessedRaw: Number(unprocessedRawRow?.c ?? 0),
        signalAtoms: Number(totalAtomsRow?.c ?? 0),
        clusters: Number(totalClustersRow?.c ?? 0),
        opportunities: Number(totalOpportunitiesRow?.c ?? 0),
        activePillars: byPillar.length,
      },
      byPillar,
      byVector,
      byIndustry,
      recentSources,
    };
  }
}

function mapRawItem(r: Record<string, unknown>): RawItemRecord {
  return {
    id: Number(r.id),
    source: String(r.source),
    externalId: String(r.external_id),
    pillar: String(r.pillar) as PillarId,
    defaultVectors: JSON.parse(String(r.default_vectors)) as SignalVector[],
    title: String(r.title),
    body: String(r.body),
    url: String(r.url),
    author: r.author ? String(r.author) : undefined,
    publishedAt: r.published_at ? String(r.published_at) : undefined,
    engagementScore: Number(r.engagement_score ?? 0),
    industryHint: r.industry_hint ? String(r.industry_hint) : undefined,
    metadata: JSON.parse(String(r.metadata_json || "{}")) as Record<string, unknown>,
    collectedAt: String(r.collected_at),
    processed: Number(r.processed) === 1,
  };
}

function mapAtom(r: Record<string, unknown>): SignalAtomRecord {
  return {
    id: Number(r.id),
    rawItemId: Number(r.raw_item_id),
    source: String(r.source),
    pillar: String(r.pillar) as PillarId,
    signalVector: String(r.signal_vector) as SignalVector,
    summary: String(r.summary),
    quoteEvidence: String(r.quote_evidence),
    personaIcp: String(r.persona_icp),
    industry: String(r.industry),
    businessModelFit: String(r.business_model_fit),
    incumbentOrTool: String(r.incumbent_or_tool),
    keywords: JSON.parse(String(r.keywords_json || "[]")) as string[],
    urgencyScore: Number(r.urgency_score),
    confidence: Number(r.confidence),
    sourceUrl: String(r.source_url),
    publishedAt: String(r.published_at),
    extractionMode: String(r.extraction_mode) as "llm" | "heuristic",
    createdAt: String(r.created_at),
  };
}

function mapCluster(r: Record<string, unknown>): TriangulatedCluster {
  return {
    id: Number(r.id),
    slug: String(r.slug),
    title: String(r.title),
    themeSummary: String(r.theme_summary),
    industries: JSON.parse(String(r.industries_json || "[]")) as string[],
    pillars: JSON.parse(String(r.pillars_json || "[]")) as PillarId[],
    vectors: JSON.parse(String(r.vectors_json || "[]")) as SignalVector[],
    pillarCount: Number(r.pillar_count),
    vectorCount: Number(r.vector_count),
    atomCount: Number(r.atom_count),
    triangulationScore: Number(r.triangulation_score),
    topKeywords: JSON.parse(String(r.top_keywords_json || "[]")) as string[],
    atomIds: JSON.parse(String(r.atom_ids_json || "[]")) as number[],
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapOpportunity(r: Record<string, unknown>): OpportunityDossier {
  return {
    id: Number(r.id),
    clusterId: Number(r.cluster_id),
    title: String(r.title),
    businessType: String(r.business_type),
    oneLiner: String(r.one_liner),
    problemThesis: String(r.problem_thesis),
    whyNowTrigger: String(r.why_now_trigger),
    willingnessToPayProof: String(r.willingness_to_pay_proof),
    targetCustomer: String(r.target_customer),
    proposedWedgeMvp: String(r.proposed_wedge_mvp),
    monetizationModel: String(r.monetization_model),
    distributionChannel: String(r.distribution_channel),
    saturationCheck: String(r.saturation_check),
    devilsAdvocateRisks: JSON.parse(String(r.devils_advocate_risks_json || "[]")) as string[],
    evidenceLinks: JSON.parse(String(r.evidence_links_json || "[]")) as OpportunityDossier["evidenceLinks"],
    convictionScore: Number(r.conviction_score),
    synthesisMode: String(r.synthesis_mode) as "llm" | "dossier_pack",
    promptPack: String(r.prompt_pack),
    createdAt: String(r.created_at),
  };
}

function mapWatchTarget(r: Record<string, unknown>): WatchTarget {
  return {
    id: Number(r.id),
    kind: String(r.kind) as WatchTarget["kind"],
    label: String(r.label),
    target: String(r.target),
    lastHash: r.last_hash ? String(r.last_hash) : undefined,
    lastSnapshot: r.last_snapshot ? String(r.last_snapshot) : undefined,
    lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : undefined,
    enabled: Number(r.enabled) === 1,
  };
}

function mapJob(r: Record<string, unknown>): StoredJobRecord {
  let report: unknown = null;
  if (r.report_json) {
    try {
      report = JSON.parse(String(r.report_json));
    } catch {
      report = null;
    }
  }
  return {
    id: String(r.id),
    kind: String(r.kind) as StoredJobKind,
    status: String(r.status) as StoredJobStatus,
    phase: String(r.phase) as StoredJobPhase,
    startedAt: String(r.started_at),
    finishedAt: r.finished_at ? String(r.finished_at) : null,
    summary: r.summary ? String(r.summary) : null,
    error: r.error ? String(r.error) : null,
    report,
    workflowId: r.workflow_id ? String(r.workflow_id) : null,
  };
}
