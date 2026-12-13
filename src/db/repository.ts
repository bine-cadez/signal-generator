import type { DatabaseSync } from "node:sqlite";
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

export class SignalRepository {
  constructor(private readonly db: DatabaseSync) {}

  insertRawItems(items: RawItemInput[]): number {
    if (items.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO raw_items (
        source, external_id, pillar, default_vectors, title, body, url,
        author, published_at, engagement_score, industry_hint, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let inserted = 0;
    this.db.exec("BEGIN");
    try {
      for (const item of items) {
        const res = stmt.run(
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
        );
        if (Number(res.changes) > 0) inserted++;
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return inserted;
  }

  getUnprocessedRawItems(limit = 300): RawItemRecord[] {
    const rows = this.db
      .prepare(`
        SELECT * FROM raw_items
        WHERE processed = 0
        ORDER BY engagement_score DESC, collected_at DESC
        LIMIT ?
      `)
      .all(limit) as Record<string, unknown>[];
    return rows.map(mapRawItem);
  }

  /**
   * Re-queue raw items whose atoms were extracted heuristically so the next extraction run can upgrade
   * them to LLM atoms (signal_atoms upserts on raw_item_id, so the old heuristic atom is replaced).
   * Returns the number of raw items re-queued.
   */
  requeueHeuristicAtomsForReextract(limit?: number): number {
    const res = this.db
      .prepare(`
        UPDATE raw_items SET processed = 0
        WHERE id IN (
          SELECT raw_item_id FROM signal_atoms
          WHERE extraction_mode = 'heuristic'
          ORDER BY id DESC
          LIMIT ?
        )
      `)
      .run(limit ?? -1);
    return Number(res.changes ?? 0);
  }

  markRawItemsProcessed(ids: number[]): void {
    if (ids.length === 0) return;
    const stmt = this.db.prepare("UPDATE raw_items SET processed = 1 WHERE id = ?");
    this.db.exec("BEGIN");
    try {
      for (const id of ids) stmt.run(id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  upsertSignalAtoms(atoms: SignalAtomInput[]): number {
    if (atoms.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO signal_atoms (
        raw_item_id, source, pillar, signal_vector, summary, quote_evidence,
        persona_icp, industry, business_model_fit, incumbent_or_tool,
        keywords_json, urgency_score, confidence, source_url, published_at, extraction_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let count = 0;
    this.db.exec("BEGIN");
    try {
      for (const a of atoms) {
        stmt.run(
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
        );
        count++;
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return count;
  }

  listSignalAtoms(filters?: {
    pillar?: string;
    vector?: string;
    industry?: string;
    q?: string;
    limit?: number;
  }): SignalAtomRecord[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];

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

    const rows = this.db
      .prepare(`
        SELECT * FROM signal_atoms
        ${where}
        ORDER BY urgency_score DESC, created_at DESC
        LIMIT ?
      `)
      .all(...params) as Record<string, unknown>[];
    return rows.map(mapAtom);
  }

  getAtomsByIds(ids: number[]): SignalAtomRecord[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(",");
    const rows = this.db
      .prepare(`SELECT * FROM signal_atoms WHERE id IN (${placeholders})`)
      .all(...ids) as Record<string, unknown>[];
    return rows.map(mapAtom);
  }

  replaceClusters(
    clusters: Array<Omit<TriangulatedCluster, "id" | "createdAt" | "updatedAt" | "atoms">>,
  ): TriangulatedCluster[] {
    this.db.exec("BEGIN");
    try {
      this.db.exec("DELETE FROM clusters");
      const stmt = this.db.prepare(`
        INSERT INTO clusters (
          slug, title, theme_summary, industries_json, pillars_json, vectors_json,
          pillar_count, vector_count, atom_count, triangulation_score, top_keywords_json, atom_ids_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const c of clusters) {
        stmt.run(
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
        );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.listClusters(50);
  }

  listClusters(limit = 30, includeAtoms = false): TriangulatedCluster[] {
    const rows = this.db
      .prepare("SELECT * FROM clusters ORDER BY triangulation_score DESC, atom_count DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map((row) => {
      const cluster = mapCluster(row);
      if (includeAtoms) {
        cluster.atoms = this.getAtomsByIds(cluster.atomIds);
      }
      return cluster;
    });
  }

  saveOpportunities(
    dossiers: Array<Omit<OpportunityDossier, "id" | "createdAt">>,
    replaceExisting = true,
  ): OpportunityDossier[] {
    this.db.exec("BEGIN");
    try {
      if (replaceExisting) {
        this.db.exec("DELETE FROM opportunities");
      }
      const stmt = this.db.prepare(`
        INSERT INTO opportunities (
          cluster_id, title, business_type, one_liner, problem_thesis,
          why_now_trigger, willingness_to_pay_proof, target_customer,
          proposed_wedge_mvp, monetization_model, distribution_channel,
          saturation_check, devils_advocate_risks_json, evidence_links_json,
          conviction_score, synthesis_mode, prompt_pack
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const d of dossiers) {
        stmt.run(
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
        );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.listOpportunities(50);
  }

  listOpportunities(limit = 30): OpportunityDossier[] {
    const rows = this.db
      .prepare("SELECT * FROM opportunities ORDER BY conviction_score DESC, created_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(mapOpportunity);
  }

  logCollectorRun(run: CollectorRunResult): void {
    this.db
      .prepare(`
        INSERT INTO collector_runs (collector_id, pillar, status, fetched, inserted, duration_ms, message)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        run.collectorId,
        run.pillar,
        run.status,
        run.fetched,
        run.inserted,
        run.durationMs,
        run.message ?? null,
      );
  }

  getLatestCollectorRuns(): CollectorRunRecord[] {
    const rows = this.db
      .prepare(`
        SELECT r.* FROM collector_runs r
        INNER JOIN (
          SELECT collector_id, MAX(id) AS max_id
          FROM collector_runs
          GROUP BY collector_id
        ) latest ON r.id = latest.max_id
        ORDER BY r.pillar ASC, r.collector_id ASC
      `)
      .all() as Record<string, unknown>[];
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

  ensureWatchTargets(defaults: Array<{ kind: WatchTarget["kind"]; label: string; target: string }>): void {
    const stmt = this.db.prepare(
      "INSERT OR IGNORE INTO watch_targets (kind, label, target, enabled) VALUES (?, ?, ?, 1)",
    );
    for (const d of defaults) {
      stmt.run(d.kind, d.label, d.target);
    }
  }

  listWatchTargets(kind?: WatchTarget["kind"]): WatchTarget[] {
    const rows = kind
      ? (this.db.prepare("SELECT * FROM watch_targets WHERE kind = ? AND enabled = 1 ORDER BY id ASC").all(kind) as Record<string, unknown>[])
      : (this.db.prepare("SELECT * FROM watch_targets ORDER BY kind ASC, id ASC").all() as Record<string, unknown>[]);
    return rows.map(mapWatchTarget);
  }

  addWatchTarget(kind: WatchTarget["kind"], label: string, target: string): WatchTarget {
    this.db
      .prepare("INSERT OR REPLACE INTO watch_targets (kind, label, target, enabled) VALUES (?, ?, ?, 1)")
      .run(kind, label, target);
    const row = this.db
      .prepare("SELECT * FROM watch_targets WHERE target = ?")
      .get(target) as Record<string, unknown>;
    return mapWatchTarget(row);
  }

  deleteWatchTarget(id: number): boolean {
    const res = this.db.prepare("DELETE FROM watch_targets WHERE id = ?").run(id);
    return Number(res.changes) > 0;
  }

  updateWatchSnapshot(id: number, hash: string, snapshot: string): void {
    this.db
      .prepare(`
        UPDATE watch_targets
        SET last_hash = ?, last_snapshot = ?, last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `)
      .run(hash, snapshot.slice(0, 6000), id);
  }

  getOverviewStats() {
    const totalRaw = Number((this.db.prepare("SELECT COUNT(*) AS c FROM raw_items").get() as { c: number }).c);
    const unprocessedRaw = Number(
      (this.db.prepare("SELECT COUNT(*) AS c FROM raw_items WHERE processed = 0").get() as { c: number }).c,
    );
    const totalAtoms = Number((this.db.prepare("SELECT COUNT(*) AS c FROM signal_atoms").get() as { c: number }).c);
    const totalClusters = Number((this.db.prepare("SELECT COUNT(*) AS c FROM clusters").get() as { c: number }).c);
    const totalOpportunities = Number(
      (this.db.prepare("SELECT COUNT(*) AS c FROM opportunities").get() as { c: number }).c,
    );

    const byPillar = this.db
      .prepare("SELECT pillar, COUNT(*) AS count FROM raw_items GROUP BY pillar ORDER BY pillar ASC")
      .all() as Array<{ pillar: PillarId; count: number }>;

    const byVector = this.db
      .prepare("SELECT signal_vector AS vector, COUNT(*) AS count FROM signal_atoms GROUP BY signal_vector")
      .all() as Array<{ vector: SignalVector; count: number }>;

    const byIndustry = this.db
      .prepare(
        "SELECT industry, COUNT(*) AS count FROM signal_atoms GROUP BY industry ORDER BY count DESC LIMIT 15",
      )
      .all() as Array<{ industry: string; count: number }>;

    const recentSources = this.db
      .prepare(
        "SELECT source, pillar, COUNT(*) AS count, MAX(collected_at) AS last_collected FROM raw_items GROUP BY source, pillar ORDER BY count DESC",
      )
      .all() as Array<{ source: string; pillar: PillarId; count: number; last_collected: string }>;

    return {
      totals: {
        rawItems: totalRaw,
        unprocessedRaw,
        signalAtoms: totalAtoms,
        clusters: totalClusters,
        opportunities: totalOpportunities,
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
    lastHash: r.last_hash ? String(r.last_hash) : null,
    lastSnapshot: r.last_snapshot ? String(r.last_snapshot) : null,
    lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
    enabled: Number(r.enabled) === 1,
  };
}
