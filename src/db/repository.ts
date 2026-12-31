import {
  DEFAULT_IDEA_LENS,
  type AlternativeWedge,
  type AtomEvidence,
  type BuyerType,
  type CollectorRunRecord,
  type CollectorRunResult,
  type CollectorYieldStat,
  type EvidenceAssessment,
  type EvidenceKind,
  type IdeaLens,
  type MarketProduct,
  type MarketState,
  type MoneyLevel,
  type OpportunityDossier,
  type OpportunityScorecard,
  type OpportunityStatus,
  type PainFrequency,
  type PillarId,
  type PipelineStage,
  type PricingModel,
  type RawItemInput,
  type RawItemRecord,
  type SignalAtomInput,
  type SignalAtomRecord,
  type SignalVector,
  type SpeakerRole,
  type StageResult,
  type StageResultInput,
  type StageVerdict,
  type ThemeCheck,
  type TriangulatedCluster,
  type ValidationStep,
  type WatchTarget,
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

export interface ListOpportunitiesOptions {
  limit?: number;
  status?: OpportunityStatus | "visible" | "all";
  /** Only those whose problem passed every evidence check (true) or missed at least one (false). */
  proven?: boolean;
  /** Only those with a statement from this day (YYYY-MM-DD) or later. */
  newestSince?: string;
}

/** A stored problem with the statements that show demand for it. */
export interface KnownProblem {
  opportunityKey: string;
  name: string;
  /** Raw item ids. */
  statements: number[];
  /** Established: its statements stay together from run to run, and new ones are added to them. */
  keep: boolean;
  /** Its statements turned out to describe different problems. */
  incoherent: boolean;
  /** Shown as an idea or as a proven problem now, so its evidence has to be checked in every run. */
  listed: boolean;
  dismissed: boolean;
}

/** A paid product with its latest numbers, and how many reviews it gained since it was first seen. */
export interface PaidProduct extends MarketProduct {
  firstSeenOn: string;
  reviewsGained: number;
}

/** Evidence columns are renamed because `raw_item_id` exists in both tables. */
const ATOM_COLUMNS = `a.*, e.kind AS ev_kind, e.money_level AS ev_money_level, e.quote AS ev_quote, e.proof AS ev_proof,
  e.verified AS ev_verified, e.speaker AS ev_speaker, e.voice AS ev_voice, e.origin AS ev_origin, e.anchor AS ev_anchor,
  e.thread AS ev_thread, e.votes AS ev_votes, e.request_note AS ev_request_note, e.settled AS ev_settled`;
const ATOM_TABLES = "signal_atoms a LEFT JOIN atom_evidence e ON e.raw_item_id = a.raw_item_id";
/** The same rule as isDemand() in src/pipeline/evidence.ts. */
const IS_DEMAND = "(e.verified = 1 AND e.speaker <> 'vendor' AND (e.votes > 0 OR (e.speaker <> 'observer' AND e.money_level > 0)))";

/** Start of the reason on ideas that were hidden because their evidence fell short. They come back once it holds up again. */
export const NOT_ENOUGH_EVIDENCE = "Not enough evidence: ";

const OPPORTUNITY_SELECT = `SELECT o.*, oe.raw_item_ids_json, oe.assessment_json
  FROM opportunities o LEFT JOIN opportunity_evidence oe ON oe.opportunity_key = o.opportunity_key`;

/** Feeds send dates as "Wed, 22 Jul 2026 09:15:00 +0000"; stored dates are compared as text. */
function isoDate(text: string | undefined): string {
  const time = text ? Date.parse(text) : Number.NaN;
  return new Date(Number.isFinite(time) ? time : Date.now()).toISOString();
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
        isoDate(item.publishedAt),
        item.engagementScore ?? 0,
        item.industryHint ?? null,
        JSON.stringify(item.metadata ?? {}),
      ],
    }));
    const results = await this.db.batch(statements);
    return results.reduce((sum, r) => sum + (r.changes > 0 ? 1 : 0), 0);
  }

  /** Which of these items are stored already. */
  async listKnownItems(source: string, externalIds: string[]): Promise<Set<string>> {
    const known = new Set<string>();
    for (const part of chunk(externalIds, 80)) {
      const rows = await this.db.all<{ external_id: string }>(
        `SELECT external_id FROM raw_items WHERE source = ? AND external_id IN (${part.map(() => "?").join(",")})`,
        [source, ...part],
      );
      for (const r of rows) known.add(r.external_id);
    }
    return known;
  }

  /** Open requests with votes that are stored, those checked longest ago first. */
  async listRequestIds(source: string, publishedSince: string): Promise<string[]> {
    const rows = await this.db.all<{ external_id: string }>(
      `SELECT external_id FROM raw_items
       WHERE source = ? AND discarded = 0 AND published_at >= ?
         AND json_extract(metadata_json, '$.votes') IS NOT NULL AND json_extract(metadata_json, '$.settled') IS NULL
       ORDER BY collected_at, id`,
      [source, publishedSince],
    );
    return rows.map((r) => r.external_id);
  }

  /** Bring stored requests up to date: votes, the date of the newest customer post, and what the vendor says. */
  async updateRequests(items: RawItemInput[]): Promise<void> {
    const atomOf = "raw_item_id = (SELECT id FROM raw_items WHERE source = ? AND external_id = ?)";
    await this.db.batch(
      items.flatMap((item): SqlStatement[] => {
        const key = [item.source, item.externalId];
        const { votes, requestNote, settled } = (item.metadata ?? {}) as { votes?: number; requestNote?: string; settled?: string };
        return [
          {
            sql: `UPDATE raw_items SET title = ?, published_at = ?, engagement_score = ?, metadata_json = ?, collected_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
              WHERE source = ? AND external_id = ?`,
            params: [item.title.slice(0, 600), isoDate(item.publishedAt), item.engagementScore ?? 0, JSON.stringify(item.metadata ?? {}), ...key],
          },
          { sql: `UPDATE signal_atoms SET published_at = ? WHERE ${atomOf}`, params: [isoDate(item.publishedAt), ...key] },
          {
            sql: `UPDATE atom_evidence SET votes = ?, request_note = ?, settled = ? WHERE ${atomOf}`,
            params: [votes ?? 0, requestNote ?? null, settled ?? null, ...key],
          },
        ];
      }),
    );
  }

  /** Stop counting a request, for example because it is gone from its board. */
  async settleRequest(source: string, externalId: string, reason: string): Promise<void> {
    await this.db.batch([
      { sql: "UPDATE raw_items SET metadata_json = json_set(metadata_json, '$.settled', ?) WHERE source = ? AND external_id = ?", params: [reason, source, externalId] },
      { sql: "UPDATE atom_evidence SET settled = ? WHERE raw_item_id = (SELECT id FROM raw_items WHERE source = ? AND external_id = ?)", params: [reason, source, externalId] },
    ]);
  }

  /**
   * Older versions stored the dates of feeds as "Wed, 22 Jul 2026 09:15:00 +0000". Compared as text, such an
   * item is newer than everything else. A date that nobody can read counts as very old.
   */
  async convertFeedDates(): Promise<number> {
    let converted = 0;
    for (const table of ["raw_items", "signal_atoms"]) {
      const rows = await this.db.all<{ id: number; published_at: string }>(
        `SELECT id, published_at FROM ${table} WHERE published_at NOT GLOB '[0-9][0-9][0-9][0-9]-*' LIMIT 5000`,
      );
      const iso = (text: string) => new Date(Date.parse(text) || 0).toISOString();
      await this.db.batch(rows.map((r) => ({ sql: `UPDATE ${table} SET published_at = ? WHERE id = ?`, params: [iso(r.published_at), r.id] })));
      converted += rows.length;
    }
    return converted;
  }

  async getRawItem(source: string, externalId: string): Promise<RawItemRecord | null> {
    const row = await this.db.get<Record<string, unknown>>("SELECT * FROM raw_items WHERE source = ? AND external_id = ?", [source, externalId]);
    return row ? mapRawItem(row) : null;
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
         SET processed = 0, discarded = 0, discard_reason = NULL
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
       SET processed = 0, discarded = 0, discard_reason = NULL
       WHERE processed = 1
         AND id IN (SELECT raw_item_id FROM signal_atoms WHERE extraction_mode = 'heuristic')`,
    );
    return res.changes;
  }

  /**
   * Queue items again that no LLM has read yet, or that were read before evidence was graded.
   * Newest first. A sales pitch stays one, so it is not read twice.
   */
  async requeueUnreviewed(sources: readonly string[], publishedSince: string, limit: number): Promise<number> {
    const res = await this.db.run(
      `UPDATE raw_items SET processed = 0 WHERE id IN (
         SELECT r.id FROM raw_items r
         JOIN signal_atoms a ON a.raw_item_id = r.id
         LEFT JOIN atom_evidence e ON e.raw_item_id = r.id
         WHERE r.processed = 1 AND (a.extraction_mode = 'heuristic' OR e.raw_item_id IS NULL)
           AND COALESCE(e.speaker, '') <> 'vendor' AND r.published_at >= ? AND r.source IN (${sources.map(() => "?").join(",")})
         ORDER BY r.published_at DESC
         LIMIT ?
       )`,
      [publishedSince, ...sources, limit],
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

  async markRawItemsDiscarded(items: Array<{ id: number; reason: string }>): Promise<void> {
    if (items.length === 0) return;
    const statements: SqlStatement[] = [];
    for (const item of items) {
      statements.push({
        sql: "UPDATE raw_items SET processed = 1, discarded = 1, discard_reason = ? WHERE id = ?",
        params: [item.reason.slice(0, 180), item.id],
      });
      // Remove any previously extracted heuristic atom if an item is now classified as noise
      statements.push({
        sql: "DELETE FROM signal_atoms WHERE raw_item_id = ?",
        params: [item.id],
      });
    }
    await this.db.batch(statements);
  }

  async upsertSignalAtoms(atoms: SignalAtomInput[]): Promise<number> {
    if (atoms.length === 0) return 0;
    const sql = `
      INSERT OR REPLACE INTO signal_atoms (
        raw_item_id, source, pillar, signal_vector, summary, quote_evidence,
        persona_icp, industry, business_model_fit, incumbent_or_tool,
        keywords_json, urgency_score, confidence, source_url, published_at, extraction_mode,
        job_to_be_done, broken_constraint, current_workaround, buyer_type, pain_frequency, jurisdiction
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        (a.jobToBeDone || "").slice(0, 220),
        (a.brokenConstraint || "").slice(0, 220),
        (a.currentWorkaround || "").slice(0, 220),
        a.buyerType || "unknown",
        a.painFrequency || "unknown",
        (a.jurisdiction || "global").slice(0, 40),
      ],
    }));
    for (const { rawItemId, evidence: e } of atoms) {
      if (!e) continue;
      statements.push({
        sql: `INSERT OR REPLACE INTO atom_evidence
          (raw_item_id, kind, money_level, quote, proof, verified, speaker, voice, origin, anchor, thread, votes, request_note, settled)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          rawItemId, e.kind, e.moneyLevel, e.quote, e.proof, e.verified ? 1 : 0, e.speaker, e.voice, e.origin,
          e.anchor, e.thread, e.votes, e.requestNote, e.settled,
        ],
      });
    }
    await this.db.batch(statements);
    return atoms.length;
  }

  /**
   * The newest graded atoms since a date: statements that show demand, or everything else (news, launches,
   * job ads, sales pitches and statements that nobody has checked).
   */
  async listThemeAtoms(what: "demand" | "context", publishedSince: string, limit: number): Promise<SignalAtomRecord[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT ${ATOM_COLUMNS} FROM ${ATOM_TABLES}
       WHERE e.raw_item_id IS NOT NULL AND a.published_at >= ? AND ${what === "demand" ? IS_DEMAND : `NOT ${IS_DEMAND}`}
       ORDER BY a.published_at DESC, a.raw_item_id DESC
       LIMIT ?`,
      [publishedSince, limit],
    );
    return rows.map(mapAtom);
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
      clauses.push(
        "(summary LIKE ? OR quote_evidence LIKE ? OR keywords_json LIKE ? OR incumbent_or_tool LIKE ? OR job_to_be_done LIKE ? OR broken_constraint LIKE ?)",
      );
      const like = `%${filters.q}%`;
      params.push(like, like, like, like, like, like);
    }

    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = filters?.limit ?? 250;
    params.push(limit);

    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT ${ATOM_COLUMNS} FROM ${ATOM_TABLES}
       ${where}
       ORDER BY urgency_score DESC, created_at DESC
       LIMIT ?`,
      params,
    );
    return rows.map(mapAtom);
  }

  async getAtomsByIds(ids: number[]): Promise<SignalAtomRecord[]> {
    return this.findAtoms("a.id", ids);
  }

  /** Raw item ids stay the same when an item is read again; atom ids do not. */
  async getAtomsByRawItemIds(rawItemIds: number[]): Promise<SignalAtomRecord[]> {
    return this.findAtoms("a.raw_item_id", rawItemIds);
  }

  private async findAtoms(column: "a.id" | "a.raw_item_id", ids: number[]): Promise<SignalAtomRecord[]> {
    const results: SignalAtomRecord[] = [];
    // Chunk below D1's 100 bound-parameter limit per statement
    for (const part of chunk(ids, 80)) {
      const rows = await this.db.all<Record<string, unknown>>(
        `SELECT ${ATOM_COLUMNS} FROM ${ATOM_TABLES} WHERE ${column} IN (${part.map(() => "?").join(",")})`,
        part,
      );
      results.push(...rows.map(mapAtom));
    }
    return results;
  }

  // ---------------------------------------------------------------------------
  // Semantic embeddings cache (one vector per atom_id, reused across runs)
  // ---------------------------------------------------------------------------

  async getAtomEmbeddings(atomIds: number[], model: string): Promise<Map<number, number[]>> {
    const map = new Map<number, number[]>();
    if (atomIds.length === 0 || !model) return map;
    for (let i = 0; i < atomIds.length; i += 80) {
      const slice = atomIds.slice(i, i + 80);
      const placeholders = slice.map(() => "?").join(",");
      const rows = await this.db.all<{ atom_id: number; vector_json: string }>(
        `SELECT atom_id, vector_json FROM atom_embeddings WHERE model = ? AND atom_id IN (${placeholders})`,
        [model, ...slice],
      );
      for (const r of rows) {
        try {
          const parsed = JSON.parse(r.vector_json) as number[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            map.set(Number(r.atom_id), parsed);
          }
        } catch {
          // Ignore malformed cached embedding
        }
      }
    }
    return map;
  }

  async upsertAtomEmbeddings(entries: Array<{ atomId: number; model: string; vector: number[] }>): Promise<void> {
    if (entries.length === 0) return;
    const sql = `
      INSERT OR REPLACE INTO atom_embeddings (atom_id, model, vector_json)
      VALUES (?, ?, ?)
    `;
    // Round to 5 decimal places to keep D1 storage compact (~3KB per 384d-768d vector)
    await this.db.batch(
      entries.map((e) => ({
        sql,
        params: [e.atomId, e.model, JSON.stringify(e.vector.map((v) => Math.round(v * 100000) / 100000))],
      })),
    );
  }

  // ---------------------------------------------------------------------------
  // Triangulated clusters
  // ---------------------------------------------------------------------------

  async replaceClusters(
    clusters: Array<Omit<TriangulatedCluster, "id" | "createdAt" | "updatedAt" | "atoms">>,
  ): Promise<TriangulatedCluster[]> {
    const statements: SqlStatement[] = [{ sql: "DELETE FROM clusters" }];
    const insertSql = `
      INSERT INTO clusters (
        slug, title, theme_summary, industries_json, pillars_json, vectors_json,
        pillar_count, vector_count, atom_count, triangulation_score, top_keywords_json, atom_ids_json,
        coherence_score, coherence_note, cluster_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          c.coherenceScore ?? 4.0,
          c.coherenceNote ?? null,
          c.clusterHash ?? null,
        ],
      });
    }
    await this.db.batch(statements);
    return this.listClusters(clusters.length);
  }

  /** Answers of the screening model, kept per set of items so an unchanged theme is not checked twice. */
  async getThemeChecks(clusterHashes: string[]): Promise<Map<string, ThemeCheck>> {
    const out = new Map<string, ThemeCheck>();
    for (const part of chunk(clusterHashes, 80)) {
      const rows = await this.db.all<Record<string, unknown>>(
        `SELECT cluster_hash, solvable, stakes, reason AS check_reason, search FROM theme_checks WHERE cluster_hash IN (${part.map(() => "?").join(",")})`,
        part,
      );
      for (const r of rows) out.set(String(r.cluster_hash), mapThemeCheck(r));
    }
    return out;
  }

  async saveThemeChecks(checks: Map<string, ThemeCheck>): Promise<void> {
    if (checks.size === 0) return;
    await this.db.batch(
      [...checks].map(([hash, c]) => ({
        sql: "INSERT OR REPLACE INTO theme_checks (cluster_hash, solvable, stakes, reason, search) VALUES (?, ?, ?, ?, ?)",
        params: [hash, c.solvable ? 1 : 0, c.stakes, c.reason, c.search],
      })),
    );
  }

  async listClusters(limit = 30, includeAtoms = false, offset = 0): Promise<TriangulatedCluster[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT c.*, t.solvable, t.stakes, t.reason AS check_reason, t.search FROM clusters c
       LEFT JOIN theme_checks t ON t.cluster_hash = c.cluster_hash
       ORDER BY c.triangulation_score DESC, c.atom_count DESC, c.id LIMIT ? OFFSET ?`,
      [limit, offset],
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

  // ---------------------------------------------------------------------------
  // Longitudinal Opportunity Dossiers (upsert + triage memory)
  // ---------------------------------------------------------------------------

  async getOpportunityByKey(opportunityKey: string): Promise<OpportunityDossier | null> {
    const row = await this.db.get<Record<string, unknown>>(
      `${OPPORTUNITY_SELECT} WHERE o.opportunity_key = ?`,
      [opportunityKey],
    );
    return row ? mapOpportunity(row) : null;
  }

  async getOpportunityById(id: number): Promise<OpportunityDossier | null> {
    const row = await this.db.get<Record<string, unknown>>(`${OPPORTUNITY_SELECT} WHERE o.id = ?`, [id]);
    return row ? mapOpportunity(row) : null;
  }

  async listOpportunitiesByKeys(keys: string[]): Promise<Map<string, OpportunityDossier>> {
    const out = new Map<string, OpportunityDossier>();
    if (keys.length === 0) return out;
    for (let i = 0; i < keys.length; i += 80) {
      const slice = keys.slice(i, i + 80);
      const placeholders = slice.map(() => "?").join(",");
      const rows = await this.db.all<Record<string, unknown>>(
        `${OPPORTUNITY_SELECT} WHERE o.opportunity_key IN (${placeholders})`,
        slice,
      );
      for (const r of rows) {
        const opp = mapOpportunity(r);
        if (opp.opportunityKey) out.set(opp.opportunityKey, opp);
      }
    }
    return out;
  }

  async saveOpportunities(dossiers: Array<Omit<OpportunityDossier, "id" | "createdAt">>): Promise<void> {
    const statements: SqlStatement[] = [];
    const keys = dossiers.map((d, idx) => d.opportunityKey || `opp-${d.clusterId ?? idx}-${Date.now()}`);
    const existingByKey = await this.listOpportunitiesByKeys(keys);
    const nowIso = new Date().toISOString();

    for (let i = 0; i < dossiers.length; i++) {
      const d = dossiers[i];
      const key = keys[i];
      const prev = existingByKey.get(key);
      const nextScore = Math.max(0, Math.min(100, Math.round(d.convictionScore)));
      if (d.evidence) statements.push(evidenceStatement(key, d.evidence, d.rawItemIds ?? []));

      if (prev && prev.synthesisMode === "llm" && d.synthesisMode === "dossier_pack") {
        // A placeholder never replaces a written brief
        statements.push({
          sql: "UPDATE opportunities SET cluster_id = ?, runs_seen = runs_seen + 1, last_seen_at = ? WHERE opportunity_key = ?",
          params: [d.clusterId, nowIso, key],
        });
      } else if (prev) {
        // Respect user triage choices (shortlisted / dismissed) across future runs
        const preservedStatus: OpportunityStatus =
          prev.status === "shortlisted" || prev.status === "dismissed" ? prev.status : d.status || "active";
        const runsSeen = (prev.runsSeen ?? 1) + 1;
        const previousScore = prev.convictionScore;

        statements.push({
          sql: `
            UPDATE opportunities SET
              cluster_id = ?,
              title = ?,
              business_type = ?,
              one_liner = ?,
              problem_thesis = ?,
              why_now_trigger = ?,
              willingness_to_pay_proof = ?,
              target_customer = ?,
              proposed_wedge_mvp = ?,
              monetization_model = ?,
              distribution_channel = ?,
              saturation_check = ?,
              market_state = ?,
              named_competitors_json = ?,
              devils_advocate_risks_json = ?,
              evidence_links_json = ?,
              conviction_score = ?,
              scorecard_json = ?,
              tarpit_check = ?,
              alternative_wedges_json = ?,
              validation_plan_json = ?,
              status = ?,
              quarantine_reason = ?,
              synthesis_mode = ?,
              prompt_pack = ?,
              cluster_hash = ?,
              runs_seen = ?,
              previous_score = ?,
              last_seen_at = ?
            WHERE opportunity_key = ?
          `,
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
            d.marketState || "unchecked",
            JSON.stringify(d.namedCompetitors ?? []),
            JSON.stringify(d.devilsAdvocateRisks),
            JSON.stringify(d.evidenceLinks),
            nextScore,
            d.scorecard ? JSON.stringify(d.scorecard) : null,
            d.tarpitCheck ?? null,
            JSON.stringify(d.alternativeWedges ?? []),
            JSON.stringify(d.validationPlan ?? []),
            preservedStatus,
            d.quarantineReason ?? null,
            d.synthesisMode,
            d.promptPack,
            d.clusterHash ?? null,
            runsSeen,
            previousScore,
            nowIso,
            key,
          ],
        });
      } else {
        statements.push({
          sql: `
            INSERT INTO opportunities (
              cluster_id, opportunity_key, title, business_type, one_liner, problem_thesis,
              why_now_trigger, willingness_to_pay_proof, target_customer,
              proposed_wedge_mvp, monetization_model, distribution_channel,
              saturation_check, market_state, named_competitors_json,
              devils_advocate_risks_json, evidence_links_json,
              conviction_score, scorecard_json, tarpit_check,
              alternative_wedges_json, validation_plan_json,
              status, dismiss_reason, quarantine_reason,
              synthesis_mode, prompt_pack, cluster_hash,
              runs_seen, previous_score, first_seen_at, last_seen_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          params: [
            d.clusterId,
            key,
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
            d.marketState || "unchecked",
            JSON.stringify(d.namedCompetitors ?? []),
            JSON.stringify(d.devilsAdvocateRisks),
            JSON.stringify(d.evidenceLinks),
            nextScore,
            d.scorecard ? JSON.stringify(d.scorecard) : null,
            d.tarpitCheck ?? null,
            JSON.stringify(d.alternativeWedges ?? []),
            JSON.stringify(d.validationPlan ?? []),
            d.status || "active",
            d.dismissReason ?? null,
            d.quarantineReason ?? null,
            d.synthesisMode,
            d.promptPack,
            d.clusterHash ?? null,
            d.runsSeen ?? 1,
            d.previousScore ?? null,
            d.firstSeenAt || nowIso,
            d.lastSeenAt || nowIso,
          ],
        });
      }
    }

    if (statements.length > 0) {
      await this.db.batch(statements);
    }
  }

  /**
   * Record that a theme was seen again, without writing a new brief. An active brief is hidden when its
   * evidence no longer holds up, and comes back when it does again. One that the user restored has kept the
   * reason why it was hidden, and stays visible.
   */
  async touchOpportunity(
    opportunityKey: string,
    clusterId: number,
    seen: { evidence: EvidenceAssessment; rawItemIds: number[]; /** What the evidence lacks. */ missing?: string },
  ): Promise<void> {
    const statements: SqlStatement[] = [
      {
        sql: "UPDATE opportunities SET cluster_id = ?, runs_seen = runs_seen + 1, last_seen_at = ? WHERE opportunity_key = ?",
        params: [clusterId, new Date().toISOString(), opportunityKey],
      },
      evidenceStatement(opportunityKey, seen.evidence, seen.rawItemIds),
    ];
    const hiddenBefore = "(status = 'quarantined' AND quarantine_reason LIKE ?)";
    statements.push(
      seen.missing
        ? {
            sql: `UPDATE opportunities SET status = 'quarantined', quarantine_reason = ? WHERE opportunity_key = ? AND ((status = 'active' AND quarantine_reason IS NULL) OR ${hiddenBefore})`,
            params: [`${NOT_ENOUGH_EVIDENCE}${seen.missing}.`, opportunityKey, `${NOT_ENOUGH_EVIDENCE}%`],
          }
        : {
            sql: `UPDATE opportunities SET status = 'active', quarantine_reason = NULL WHERE opportunity_key = ? AND ${hiddenBefore}`,
            params: [opportunityKey, `${NOT_ENOUGH_EVIDENCE}%`],
          },
    );
    await this.db.batch(statements);
  }

  /** Replace what is known about a theme's demand, without touching its brief. */
  async saveOpportunityEvidence(opportunityKey: string, evidence: EvidenceAssessment, rawItemIds: number[]): Promise<void> {
    await this.db.batch([evidenceStatement(opportunityKey, evidence, rawItemIds)]);
  }

  /** Remember which statements belong to stored problems, without judging them again. */
  async saveOpportunityItems(problems: Array<{ opportunityKey: string; rawItemIds: number[] }>): Promise<void> {
    await this.db.batch(
      problems.map((p) => ({
        sql: "UPDATE opportunity_evidence SET raw_item_ids_json = ? WHERE opportunity_key = ?",
        params: [JSON.stringify(p.rawItemIds), p.opportunityKey],
      })),
    );
  }

  /**
   * Stored problems with their statements. A problem is established once enough people have it, a brief was
   * written or somebody decided about it, unless its statements turned out to describe different problems.
   */
  async listKnownProblems(): Promise<KnownProblem[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT o.opportunity_key, o.title, o.status, o.synthesis_mode,
         json_extract(oe.assessment_json, '$.problem') AS problem,
         json_extract(oe.assessment_json, '$.passed') AS passed,
         json_extract(oe.assessment_json, '$.gates') AS gates_json,
         (SELECT json_group_array(e.raw_item_id) FROM json_each(oe.raw_item_ids_json) j
            JOIN atom_evidence e ON e.raw_item_id = j.value WHERE ${IS_DEMAND}) AS statements_json,
         EXISTS (SELECT 1 FROM json_each(oe.raw_item_ids_json) j
            JOIN raw_items r ON r.id = j.value WHERE r.source = 'submitted_evidence') AS has_submitted
       FROM opportunity_evidence oe JOIN opportunities o ON o.opportunity_key = oe.opportunity_key
       ORDER BY o.status IN ('active', 'shortlisted', 'dismissed') DESC, passed DESC, oe.updated_at DESC
       LIMIT 1000`,
    );
    return rows.map((r) => {
      const status = String(r.status);
      const gates = safeJsonParse<EvidenceAssessment["gates"]>(r.gates_json, []);
      const established =
        gates.some((g) => g.id === "voices" && g.passed) || r.synthesis_mode === "llm" || status === "shortlisted" || status === "dismissed" || Number(r.has_submitted) === 1;
      // Not checked is not the same as wrong
      const incoherent = gates.some((g) => g.id === "coherent" && !g.passed && !g.unchecked);
      return {
        opportunityKey: String(r.opportunity_key),
        name: String(r.problem ?? r.title),
        statements: safeJsonParse<number[]>(r.statements_json, []),
        keep: established && !gates.some((g) => g.id === "coherent" && !g.passed),
        incoherent,
        listed: status === "active" || status === "shortlisted" || Number(r.passed) === 1,
        dismissed: status === "dismissed",
      };
    });
  }

  /**
   * Hide active briefs from before evidence was graded. Shortlisted and dismissed ones stay as they are, and
   * so does one that was restored after it had been hidden.
   */
  async quarantineUngradedBriefs(reason: string): Promise<number> {
    const res = await this.db.run(
      `UPDATE opportunities SET status = 'quarantined', quarantine_reason = ?
       WHERE status = 'active' AND quarantine_reason IS NULL AND opportunity_key NOT IN (SELECT opportunity_key FROM opportunity_evidence)`,
      [reason],
    );
    return res.changes;
  }

  // ---------------------------------------------------------------------------
  // Paid products (one snapshot per product and day)
  // ---------------------------------------------------------------------------

  async saveMarketProducts(products: MarketProduct[]): Promise<void> {
    if (products.length === 0) return;
    await this.db.batch(
      products.map((p) => ({
        sql: `INSERT OR REPLACE INTO market_products
          (anchor, observed_on, marketplace, name, url, category, price_from, price_100_users, currency, period, pricing, rating, review_count, unhappy_count, installs)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          p.anchor, p.observedOn, p.marketplace, p.name, p.url, p.category ?? null, p.priceFrom, p.price100Users ?? null, p.currency, p.period,
          p.pricing, p.rating, p.reviewCount, p.unhappyCount, p.installs,
        ],
      })),
    );
  }

  /** Latest snapshot of each product, unhappiest paying customers first. */
  async listPaidProducts(filter: { anchors?: string[]; marketplace?: string; limit?: number } = {}): Promise<PaidProduct[]> {
    if (filter.anchors?.length === 0) return [];
    const out: PaidProduct[] = [];
    // Chunked to stay below D1's 100 bound parameters per statement
    const chunks = filter.anchors ? chunk(filter.anchors, 80) : [null];
    for (const anchors of chunks) {
      const where = [
        "p.observed_on = seen.last_on",
        ...(anchors ? [`p.anchor IN (${anchors.map(() => "?").join(",")})`] : ["p.pricing <> 'free'"]),
        ...(filter.marketplace ? ["p.marketplace = ?"] : []),
      ];
      const rows = await this.db.all<Record<string, unknown>>(
        `SELECT p.*, seen.first_on, seen.first_reviews FROM market_products p
         JOIN (
           SELECT anchor, MAX(observed_on) AS last_on, MIN(observed_on) AS first_on, MIN(review_count) AS first_reviews
           FROM market_products GROUP BY anchor
         ) seen ON seen.anchor = p.anchor
         WHERE ${where.join(" AND ")}
         ORDER BY p.unhappy_count DESC, p.review_count DESC
         LIMIT ?`,
        [...(anchors ?? []), ...(filter.marketplace ? [filter.marketplace] : []), filter.limit ?? 500],
      );
      out.push(...rows.map(mapPaidProduct));
    }
    return out;
  }

  /** By product: how many different people with a checked complaint or request were read since a date. */
  async countUnhappyPeople(anchors: string[], publishedSince: string): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const part of chunk(anchors, 80)) {
      const rows = await this.db.all<{ anchor: string; people: number }>(
        `SELECT e.anchor, COUNT(DISTINCT e.voice) AS people FROM atom_evidence e
         JOIN signal_atoms a ON a.raw_item_id = e.raw_item_id
         WHERE e.verified = 1 AND e.money_level >= 1 AND e.kind <> 'context' AND a.published_at >= ?
           AND e.anchor IN (${part.map(() => "?").join(",")})
         GROUP BY e.anchor`,
        [publishedSince, ...part],
      );
      for (const r of rows) out.set(r.anchor, Number(r.people));
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Research pipeline results
  // ---------------------------------------------------------------------------

  async addStageResult(opportunityKey: string, result: StageResultInput): Promise<void> {
    await this.db.run(
      "INSERT INTO stage_results (opportunity_key, stage, verdict, model, summary, details_json) VALUES (?, ?, ?, ?, ?, ?)",
      [opportunityKey, result.stage, result.verdict, result.model, result.summary, result.details === undefined || result.details === null ? null : JSON.stringify(result.details)],
    );
  }

  /** Every recorded result for a theme, oldest first. */
  async listStageResults(opportunityKey: string): Promise<StageResult[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      "SELECT * FROM stage_results WHERE opportunity_key = ? ORDER BY id ASC",
      [opportunityKey],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      opportunityKey: String(r.opportunity_key),
      stage: String(r.stage) as PipelineStage,
      verdict: String(r.verdict) as StageVerdict,
      model: r.model ? String(r.model) : null,
      summary: String(r.summary),
      details: safeJsonParse<unknown>(r.details_json, null),
      createdAt: String(r.created_at),
    }));
  }

  async listOpportunities(limitOrOpts: number | ListOpportunitiesOptions = 30): Promise<OpportunityDossier[]> {
    const opts: ListOpportunitiesOptions = typeof limitOrOpts === "number" ? { limit: limitOrOpts } : limitOrOpts;
    const limit = opts.limit ?? 30;
    const status = opts.status ?? "visible";

    const clauses: string[] = [];
    const params: SqlParam[] = [];
    if (status === "visible") {
      clauses.push("status IN ('active', 'shortlisted')");
    } else if (status !== "all") {
      clauses.push("status = ?");
      params.push(status);
    }
    if (opts.proven !== undefined) clauses.push(`json_extract(oe.assessment_json, '$.passed') = ${opts.proven ? 1 : 0}`);
    if (opts.newestSince) {
      clauses.push("json_extract(oe.assessment_json, '$.newestAt') >= ?");
      params.push(opts.newestSince);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(limit);

    const rows = await this.db.all<Record<string, unknown>>(
      `${OPPORTUNITY_SELECT}
       ${where}
       ORDER BY
         CASE WHEN status = 'shortlisted' THEN 0 WHEN status = 'active' THEN 1 ELSE 2 END ASC,
         COALESCE(json_extract(oe.assessment_json, '$.passed'), 0) DESC,
         MIN(conviction_score, COALESCE(json_extract(oe.assessment_json, '$.score'), 100)) DESC,
         last_seen_at DESC
       LIMIT ?`,
      params,
    );
    return rows.map(mapOpportunity);
  }

  async updateOpportunityStatus(
    id: number,
    status: OpportunityStatus,
    dismissReason?: string | null,
  ): Promise<OpportunityDossier | null> {
    await this.db.run(
      `UPDATE opportunities
       SET status = ?, dismiss_reason = ?, last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
      [status, status === "dismissed" ? (dismissReason ?? null) : null, id],
    );
    return this.getOpportunityById(id);
  }

  async listDismissedFeedback(limit = 20): Promise<Array<{ title: string; businessType: string; dismissReason: string | null }>> {
    const rows = await this.db.all<{ title: string; business_type: string; dismiss_reason: string | null }>(
      `SELECT title, business_type, dismiss_reason
       FROM opportunities
       WHERE status = 'dismissed'
       ORDER BY last_seen_at DESC
       LIMIT ?`,
      [limit],
    );
    return rows.map((r) => ({
      title: String(r.title),
      businessType: String(r.business_type),
      dismissReason: r.dismiss_reason ? String(r.dismiss_reason) : null,
    }));
  }

  // ---------------------------------------------------------------------------
  // App settings (Idea Lens + Collector Enable/Disable Overrides)
  // ---------------------------------------------------------------------------

  async getSetting<T>(key: string): Promise<T | null> {
    const row = await this.db.get<{ value_json: string }>("SELECT value_json FROM app_settings WHERE key = ?", [key]);
    if (!row) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    await this.db.run(
      `INSERT OR REPLACE INTO app_settings (key, value_json, updated_at)
       VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
      [key, JSON.stringify(value)],
    );
  }

  /** What a job has spent so far. Written after every reply, because a step that is cut off returns nothing. */
  async saveRunSpend(jobId: string, spent: { calls: number; costUsd: number }): Promise<void> {
    // Replies come in at the same time, so a late write must not put the numbers back
    await this.db.run(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES ('run_spend', json_object('jobId', ?, 'calls', ?, 'costUsd', ?), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
       WHERE json_extract(app_settings.value_json, '$.jobId') <> json_extract(excluded.value_json, '$.jobId')
          OR (json_extract(excluded.value_json, '$.calls') >= json_extract(app_settings.value_json, '$.calls')
              AND json_extract(excluded.value_json, '$.costUsd') >= json_extract(app_settings.value_json, '$.costUsd'))`,
      [jobId, spent.calls, spent.costUsd],
    );
  }

  async getRunSpend(jobId: string): Promise<{ calls: number; costUsd: number }> {
    const stored = await this.getSetting<{ jobId: string; calls: number; costUsd: number }>("run_spend");
    return stored?.jobId === jobId ? { calls: stored.calls, costUsd: stored.costUsd } : { calls: 0, costUsd: 0 };
  }

  async getIdeaLens(): Promise<IdeaLens> {
    const stored = await this.getSetting<Partial<IdeaLens>>("idea_lens");
    if (!stored) return { ...DEFAULT_IDEA_LENS };
    return {
      builderMode:
        stored.builderMode === "solo" || stored.builderMode === "small_team" || stored.builderMode === "any"
          ? stored.builderMode
          : DEFAULT_IDEA_LENS.builderMode,
      preferredModels: Array.isArray(stored.preferredModels) && stored.preferredModels.length
        ? stored.preferredModels.map(String)
        : [...DEFAULT_IDEA_LENS.preferredModels],
      targetPriceBand: typeof stored.targetPriceBand === "string" && stored.targetPriceBand.trim()
        ? stored.targetPriceBand.trim()
        : DEFAULT_IDEA_LENS.targetPriceBand,
      maxMvpWeeks: Number.isFinite(stored.maxMvpWeeks)
        ? Math.max(1, Math.min(26, Math.round(Number(stored.maxMvpWeeks))))
        : DEFAULT_IDEA_LENS.maxMvpWeeks,
      excludedDomains: Array.isArray(stored.excludedDomains)
        ? stored.excludedDomains.map(String).filter(Boolean)
        : [...DEFAULT_IDEA_LENS.excludedDomains],
      customFocus: typeof stored.customFocus === "string" ? stored.customFocus.trim().slice(0, 400) : "",
      founderProfile: typeof stored.founderProfile === "string" ? stored.founderProfile.trim().slice(0, 1000) : "",
    };
  }

  async saveIdeaLens(lens: IdeaLens): Promise<IdeaLens> {
    await this.setSetting("idea_lens", lens);
    return this.getIdeaLens();
  }

  async getCollectorOverrides(): Promise<Record<string, boolean>> {
    const stored = await this.getSetting<Record<string, boolean>>("collector_overrides");
    return stored && typeof stored === "object" ? stored : {};
  }

  async setCollectorEnabled(collectorId: string, enabled: boolean): Promise<Record<string, boolean>> {
    const current = await this.getCollectorOverrides();
    current[collectorId] = enabled;
    await this.setSetting("collector_overrides", current);
    return current;
  }

  // ---------------------------------------------------------------------------
  // Collector runs & Signal Yield tracking
  // ---------------------------------------------------------------------------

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

  /** Which of the collectors in use returned nothing in each of their last `runs` runs, with the latest message. */
  async listSilentCollectors(inUse: string[], runs = 3): Promise<Array<{ collectorId: string; message: string | null }>> {
    const rows = await this.db.all<{ collector_id: string; message: string | null }>(
      `SELECT collector_id, MAX(CASE WHEN n = 1 THEN message END) AS message FROM (
         SELECT collector_id, fetched, message, ROW_NUMBER() OVER (PARTITION BY collector_id ORDER BY id DESC) AS n
         FROM collector_runs
         WHERE status <> 'skipped' AND collector_id <> 'website_change_monitor' -- reports changes only, so nothing is normal
       ) WHERE n <= ?
       GROUP BY collector_id
       HAVING COUNT(*) = ? AND SUM(fetched) = 0
       ORDER BY collector_id`,
      [runs, runs],
    );
    return rows.filter((r) => inUse.includes(r.collector_id)).map((r) => ({ collectorId: r.collector_id, message: r.message }));
  }

  async getCollectorYieldStats(): Promise<CollectorYieldStat[]> {
    const rows = await this.db.all<{
      source: string;
      total_raw: number;
      processed_raw: number;
      discarded_raw: number;
      kept_atoms: number;
    }>(`
      SELECT
        r.source AS source,
        COUNT(r.id) AS total_raw,
        SUM(CASE WHEN r.processed = 1 THEN 1 ELSE 0 END) AS processed_raw,
        SUM(CASE WHEN r.discarded = 1 THEN 1 ELSE 0 END) AS discarded_raw,
        COUNT(a.id) AS kept_atoms
      FROM raw_items r
      LEFT JOIN signal_atoms a ON a.raw_item_id = r.id
      GROUP BY r.source
    `);
    return rows.map((r) => ({
      source: String(r.source),
      totalRaw: Number(r.total_raw ?? 0),
      processedRaw: Number(r.processed_raw ?? 0),
      keptAtoms: Number(r.kept_atoms ?? 0),
      discardedRaw: Number(r.discarded_raw ?? 0),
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
      discardedRawRow,
      totalAtomsRow,
      totalClustersRow,
      oppStatusRows,
      byPillar,
      byVector,
      byIndustry,
      recentSources,
    ] = await Promise.all([
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM raw_items"),
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM raw_items WHERE processed = 0"),
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM raw_items WHERE discarded = 1"),
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM signal_atoms"),
      this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM clusters"),
      this.db.all<{ status: string; count: number }>(
        "SELECT status, COUNT(*) AS count FROM opportunities GROUP BY status",
      ),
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

    const statusCounts = new Map(oppStatusRows.map((r) => [r.status, Number(r.count ?? 0)]));
    const activeOpps = (statusCounts.get("active") ?? 0) + (statusCounts.get("shortlisted") ?? 0);
    const shortlistedOpps = statusCounts.get("shortlisted") ?? 0;
    const quarantinedOpps = statusCounts.get("quarantined") ?? 0;
    const dismissedOpps = statusCounts.get("dismissed") ?? 0;

    return {
      totals: {
        rawItems: Number(totalRawRow?.c ?? 0),
        unprocessedRaw: Number(unprocessedRawRow?.c ?? 0),
        discardedRaw: Number(discardedRawRow?.c ?? 0),
        signalAtoms: Number(totalAtomsRow?.c ?? 0),
        clusters: Number(totalClustersRow?.c ?? 0),
        opportunities: activeOpps,
        shortlistedOpportunities: shortlistedOpps,
        quarantinedOpportunities: quarantinedOpps,
        dismissedOpportunities: dismissedOpps,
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
    discarded: Number(r.discarded ?? 0) === 1,
    discardReason: r.discard_reason ? String(r.discard_reason) : null,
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
    jobToBeDone: r.job_to_be_done ? String(r.job_to_be_done) : "",
    brokenConstraint: r.broken_constraint ? String(r.broken_constraint) : "",
    currentWorkaround: r.current_workaround ? String(r.current_workaround) : "",
    buyerType: (r.buyer_type ? String(r.buyer_type) : "unknown") as BuyerType,
    painFrequency: (r.pain_frequency ? String(r.pain_frequency) : "unknown") as PainFrequency,
    jurisdiction: r.jurisdiction ? String(r.jurisdiction) : "global",
    evidence: r.ev_kind ? mapEvidence(r) : undefined,
    createdAt: String(r.created_at),
  };
}

function mapEvidence(r: Record<string, unknown>): AtomEvidence {
  return {
    kind: String(r.ev_kind) as EvidenceKind,
    moneyLevel: Number(r.ev_money_level) as MoneyLevel,
    quote: String(r.ev_quote),
    proof: r.ev_proof ? String(r.ev_proof) : null,
    verified: Number(r.ev_verified) === 1,
    speaker: String(r.ev_speaker) as SpeakerRole,
    voice: String(r.ev_voice),
    origin: String(r.ev_origin),
    anchor: r.ev_anchor ? String(r.ev_anchor) : null,
    thread: r.ev_thread ? String(r.ev_thread) : null,
    votes: Number(r.ev_votes ?? 0),
    requestNote: r.ev_request_note ? String(r.ev_request_note) : null,
    settled: r.ev_settled ? String(r.ev_settled) : null,
  };
}

function mapPaidProduct(r: Record<string, unknown>): PaidProduct {
  const number = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    anchor: String(r.anchor),
    marketplace: String(r.marketplace),
    name: String(r.name),
    url: String(r.url),
    category: r.category ? String(r.category) : undefined,
    priceFrom: number(r.price_from),
    price100Users: number(r.price_100_users),
    currency: r.currency ? String(r.currency) : null,
    period: r.period ? (String(r.period) as MarketProduct["period"]) : null,
    pricing: String(r.pricing) as PricingModel,
    rating: number(r.rating),
    reviewCount: Number(r.review_count),
    unhappyCount: Number(r.unhappy_count),
    installs: number(r.installs),
    observedOn: String(r.observed_on),
    firstSeenOn: String(r.first_on),
    reviewsGained: Math.max(0, Number(r.review_count) - Number(r.first_reviews)),
  };
}

function evidenceStatement(opportunityKey: string, evidence: EvidenceAssessment, rawItemIds: number[]): SqlStatement {
  return {
    sql: `INSERT OR REPLACE INTO opportunity_evidence (opportunity_key, raw_item_ids_json, assessment_json, updated_at)
      VALUES (?, ?, ?, ?)`,
    params: [opportunityKey, JSON.stringify(rawItemIds), JSON.stringify(evidence), new Date().toISOString()],
  };
}

function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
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
    coherenceScore: r.coherence_score !== undefined && r.coherence_score !== null ? Number(r.coherence_score) : 4.0,
    coherenceNote: r.coherence_note ? String(r.coherence_note) : null,
    clusterHash: r.cluster_hash ? String(r.cluster_hash) : null,
    ...(r.check_reason ? { check: mapThemeCheck(r) } : {}),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapThemeCheck(r: Record<string, unknown>): ThemeCheck {
  return {
    solvable: Number(r.solvable) === 1,
    stakes: r.stakes === "money" ? "money" : "friction",
    reason: String(r.check_reason),
    search: String(r.search ?? ""),
  };
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

function mapOpportunity(r: Record<string, unknown>): OpportunityDossier {
  const evidence = safeJsonParse<EvidenceAssessment | null>(r.assessment_json, null);
  return {
    id: Number(r.id),
    clusterId: r.cluster_id !== null && r.cluster_id !== undefined ? Number(r.cluster_id) : null,
    opportunityKey: r.opportunity_key ? String(r.opportunity_key) : undefined,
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
    marketState: (r.market_state ? String(r.market_state) : "unchecked") as MarketState,
    namedCompetitors: safeJsonParse<string[]>(r.named_competitors_json, []),
    devilsAdvocateRisks: safeJsonParse<string[]>(r.devils_advocate_risks_json, []),
    evidenceLinks: safeJsonParse<OpportunityDossier["evidenceLinks"]>(r.evidence_links_json, []),
    // Evidence can weaken after the brief was written, and an idea is never better than its evidence
    convictionScore: Math.min(Number(r.conviction_score), evidence?.score ?? 100),
    scorecard: safeJsonParse<OpportunityScorecard | null>(r.scorecard_json, null),
    tarpitCheck: r.tarpit_check ? String(r.tarpit_check) : null,
    alternativeWedges: safeJsonParse<AlternativeWedge[]>(r.alternative_wedges_json, []),
    validationPlan: safeJsonParse<ValidationStep[]>(r.validation_plan_json, []),
    status: (r.status ? String(r.status) : "active") as OpportunityStatus,
    dismissReason: r.dismiss_reason ? String(r.dismiss_reason) : null,
    quarantineReason: r.quarantine_reason ? String(r.quarantine_reason) : null,
    synthesisMode: String(r.synthesis_mode) as "llm" | "dossier_pack",
    promptPack: String(r.prompt_pack),
    clusterHash: r.cluster_hash ? String(r.cluster_hash) : null,
    evidence,
    rawItemIds: safeJsonParse<number[]>(r.raw_item_ids_json, []),
    runsSeen: Number(r.runs_seen ?? 1),
    previousScore: r.previous_score !== null && r.previous_score !== undefined ? Number(r.previous_score) : null,
    firstSeenAt: r.first_seen_at ? String(r.first_seen_at) : String(r.created_at),
    lastSeenAt: r.last_seen_at ? String(r.last_seen_at) : String(r.created_at),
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
