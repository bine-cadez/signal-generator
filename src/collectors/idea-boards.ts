import type { RawItemInput } from "../types.js";
import { fetchJson, HttpError, mapWithConcurrency } from "../utils/http.js";
import { describesWorkaround, MAX_EVIDENCE_AGE_DAYS, splitSentences, statesPayment, THEME_WINDOW_DAYS } from "../pipeline/evidence.js";
import { truncate } from "../utils/text.js";
import { discourse, isVendorPost, postText, topicTags, type DiscoursePost, type DiscourseTopic } from "./discourse.js";
import { platformAnchor, platformProducts } from "./platforms.js";
import type { Collector, CollectorContext } from "./types.js";

/**
 * Boards where customers of paid products ask for features and vote on them. An open request with many
 * votes is demand that the vendor has not met, and its comments show who already sells a workaround.
 *
 * A request can be twenty years old, and its page changes whenever somebody edits a label. It is as recent
 * as the last thing a customer wrote there. Stored requests are read again, because vendors do ship some.
 */

interface IdeaPost {
  id: string;
  author?: string;
  date?: string;
  text: string;
  url: string;
  byVendor: boolean;
}

interface Idea {
  key: string;
  board: string;
  industry: string;
  platform: string;
  title: string;
  text: string;
  url: string;
  author?: string;
  /** Staff and partners file requests for their customers. The votes are the customers' own. */
  byVendor: boolean;
  votes: number;
  created?: string;
  /** What the board shows about its state, e.g. 'vendor status "Gathering Interest"'. */
  state: string[];
  /** Why it is no longer open: the vendor is building it, has shipped it or has closed it. A plain "no" does not settle it. */
  settled: string | null;
  /** What the vendor last said about it. */
  vendorNote: string | null;
  posts: IdeaPost[];
}

/** One request as the items to store: the request itself first, then what people wrote about it. */
interface Entry {
  key: string;
  platform: string;
  /** Day of the newest post by a customer. */
  date: string;
  settled: boolean;
  items: RawItemInput[];
}

const COMMENTS_PER_IDEA = 5;
const PITCHES_PER_IDEA = 2;
/** "+1" and "any news?" say nothing about the problem. */
const MIN_COMMENT_LENGTH = 60;
/** Makers of competing products answer in these threads. Only plain cases; the reading model spots the others. */
const PITCH =
  /\bdisclosure\b|\bi work (?:for|at)\b|\bi(?:['’]?m| am) (?:the|one of the|a) (?:developers?|founders?|makers?|vendor|author) (?:of|behind|at)\b|\bour (?:marketplace app|add-?on|plugin|extension)\b/i;

export const ideaBoardsCollector: Collector = {
  descriptor: {
    id: "idea_boards",
    name: "Idea boards: features that paying customers vote for",
    pillar: "1_direct_pain",
    costTier: "free_no_key",
    estimatedCostNote: "$0, public Jira and Discourse JSON",
    description:
      "Open feature requests with their votes, the vendor's status and the newest comments, from Atlassian (Jira, Confluence, JSM), n8n, Asana, Glide, Coda, QuickFile, Auth0 and Ghost",
    enabledByDefault: true,
  },
  isConfigured: () => true,
  async collect(ctx) {
    const boards = ctx.config.discourseForums.filter((f) => f.ideas);
    const entries = (await Promise.all([collectAtlassian(ctx), ...boards.map((board) => collectBoard(ctx, board))])).flat();
    await ctx.saveProducts(platformProducts(entries.map((e) => e.platform)));
    return entries.flatMap((e) => e.items);
  },
};

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

function toEntry(idea: Idea): Entry {
  const lastPost = idea.posts.filter((p) => !p.byVendor && p.date && !PITCH.test(p.text)).map((p) => p.date!).sort().at(-1);
  const date = [idea.created ?? "", lastPost ?? ""].sort().at(-1)!;
  return { key: idea.key, platform: idea.platform, date, settled: idea.settled !== null, items: toItems(idea, date, lastPost) };
}

function toItems(idea: Idea, date: string, lastPost: string | undefined): RawItemInput[] {
  const thread = `idea:${idea.key}`;
  const oldest = daysAgo(THEME_WINDOW_DAYS);
  const recent = idea.posts.filter((p) => !p.byVendor && p.author !== idea.author && (p.date ?? "") > oldest && p.text.length >= MIN_COMMENT_LENGTH);
  const pitches = recent.filter((p) => PITCH.test(p.text)).reverse();
  const authors = new Set<string>();
  const comments = recent
    .filter((p) => !pitches.includes(p))
    .sort((a, b) => tellsMore(b.text) - tellsMore(a.text))
    .filter((p) => !p.author || (!authors.has(p.author) && authors.add(p.author)));
  const common = { source: "idea_boards", pillar: "1_direct_pain" as const, industryHint: idea.industry };
  const request: RawItemInput = {
    ...common,
    externalId: idea.key,
    defaultVectors: ["pain_friction"],
    title: `[${idea.board} request, ${idea.votes} votes] ${idea.title}`,
    body: truncate(idea.text || idea.title, 2500),
    url: idea.url,
    author: idea.author,
    publishedAt: date,
    engagementScore: 20 + idea.votes,
    metadata: {
      anchor: platformAnchor(idea.platform),
      thread,
      votes: idea.votes,
      requestNote: [
        `asked ${idea.created?.slice(0, 7) ?? "on an unknown date"}${idea.byVendor ? " by staff or a partner of the vendor" : ""}`,
        lastPost ? `last customer comment ${lastPost}` : "no customer comments",
        ...idea.state,
        ...(idea.vendorNote ? [`vendor: "${truncate(idea.vendorNote, 260)}"`] : []),
      ].join("; "),
      speaker: idea.byVendor ? "observer" : "customer",
      ...(idea.settled ? { settled: idea.settled } : {}),
    },
  };
  if (idea.settled) return [request];

  return [
    request,
    ...[...comments.slice(0, COMMENTS_PER_IDEA), ...pitches.slice(0, PITCHES_PER_IDEA)].map((post): RawItemInput => {
      const isPitch = pitches.includes(post);
      return {
        ...common,
        externalId: `${idea.key}:${post.id}`,
        defaultVectors: [isPitch ? "market_saturation" : "pain_friction"],
        title: `[${idea.board} ${isPitch ? "vendor reply" : "comment"}] ${idea.title}`,
        body: truncate(post.text, 1800),
        url: post.url,
        author: post.author,
        publishedAt: post.date,
        engagementScore: 15,
        metadata: { anchor: platformAnchor(idea.platform), thread, ...(isPitch ? { speaker: "vendor" } : {}) },
      };
    }),
  ];
}

/** Comments about money or manual work say the most, then longer ones. */
function tellsMore(text: string): number {
  const concrete = splitSentences(text).some((s) => statesPayment(s) || describesWorkaround(s));
  return (concrete ? 1_000 : 0) + Math.min(800, text.length);
}

/** Worth storing for the first time: still open, and a customer wrote something lately. */
const isUsable = (e: Entry) => !e.settled && e.date >= daysAgo(MAX_EVIDENCE_AGE_DAYS).slice(0, 10);

const listStored = (ctx: CollectorContext) => ctx.repo.listRequestIds("idea_boards", daysAgo(THEME_WINDOW_DAYS));

// ---------------------------------------------------------------------------
// Atlassian's public tracker
// ---------------------------------------------------------------------------

const JIRA = "https://jira.atlassian.com";
const JIRA_IDEAS_PER_RUN = 15;
/** Requests per page. The answer contains all of their comments. */
const JIRA_PAGE = 50;
const JIRA_PAGES = 9;
const JIRA_FIELDS = "summary,description,votes,status,resolution,created,reporter,comment";
const JIRA_KEY = /^[A-Z]+-\d+$/;
const JIRA_PROJECTS: Record<string, { platform: string; board: string }> = {
  JRACLOUD: { platform: "jira", board: "Jira" },
  JSDCLOUD: { platform: "jsm", board: "Jira Service Management" },
  CONFCLOUD: { platform: "confluence", board: "Confluence" },
};
/** Recent or declined requests that people still ask for. Older open ones mostly have a solution on the marketplace. */
const JIRA_QUERY = `project in (${Object.keys(JIRA_PROJECTS).join(", ")}) AND issuetype = Suggestion AND resolution = Unresolved AND (created >= -900d OR status = "Not Being Considered") AND votes >= 20 AND updated >= -180d ORDER BY votes DESC`;
/** The vendor is about to ship these. */
const JIRA_IN_THE_WORKS = /progress|release|short term|implement/i;
/** The vendor said no, so the demand stays unmet. Every other resolution settles a request. */
const JIRA_DECLINED = /won['’]?t|low engagement|timed out/i;

interface JiraIssue {
  key: string;
  fields: {
    summary: string;
    description?: string | null;
    created?: string;
    votes?: { votes?: number };
    status?: { name?: string };
    resolution?: { name?: string } | null;
    reporter?: JiraUser | null;
    comment?: { comments?: Array<{ id: string; created?: string; body?: string; author?: JiraUser }> };
  };
}

interface JiraUser {
  name?: string;
  displayName?: string;
}

const isAtlassian = (user: JiraUser | null | undefined) => /@atlassian\.com$|\batlassian\b/i.test(`${user?.name ?? ""} ${user?.displayName ?? ""}`);

/** The best new requests, and the present state of all stored ones. */
async function collectAtlassian(ctx: CollectorContext): Promise<Entry[]> {
  const search = async (jql: string, startAt = 0): Promise<Entry[]> => {
    // One key that no longer exists would otherwise fail the whole search
    const query = new URLSearchParams({ jql, fields: JIRA_FIELDS, maxResults: String(JIRA_PAGE), startAt: String(startAt), validateQuery: "false" });
    try {
      const { issues = [] } = await fetchJson<{ issues?: JiraIssue[] }>(`${JIRA}/rest/api/2/search?${query}`, { userAgent: ctx.config.userAgent, timeoutMs: 25_000 });
      return issues.flatMap((issue) => parseJiraIdea(issue) ?? []).map(toEntry);
    } catch (error) {
      ctx.reportIssue(error);
      return [];
    }
  };
  const pages = Array.from({ length: JIRA_PAGES }, (_, i) => i * JIRA_PAGE);
  const open = (await mapWithConcurrency(pages, 2, (startAt) => search(JIRA_QUERY, startAt))).flat();

  // The search no longer finds requests that were closed or have gone quiet
  const elsewhere = (await listStored(ctx)).filter((key) => JIRA_KEY.test(key) && !open.some((e) => e.key === key));
  const parts = [0, 1, 2].map((i) => elsewhere.slice(i * JIRA_PAGE, (i + 1) * JIRA_PAGE)).filter((keys) => keys.length > 0);
  const entries = [...open, ...(await mapWithConcurrency(parts, 2, (keys) => search(`key in (${keys.join(", ")})`))).flat()];

  const stored = await ctx.repo.listKnownItems("idea_boards", entries.map((e) => e.key));
  return [...entries.filter((e) => !stored.has(e.key) && isUsable(e)).slice(0, JIRA_IDEAS_PER_RUN), ...entries.filter((e) => stored.has(e.key))];
}

export function parseJiraIdea({ key, fields }: JiraIssue): Idea | null {
  const project = JIRA_PROJECTS[key.split("-")[0]];
  if (!project) return null;
  const description = readJiraMarkup(fields.description ?? "");
  const url = `${JIRA}/browse/${key}`;
  const posts = (fields.comment?.comments ?? []).map((c): IdeaPost => ({
    id: c.id,
    author: c.author?.displayName,
    date: c.created?.slice(0, 10),
    text: readJiraMarkup(c.body ?? "").text,
    url: `${url}?focusedCommentId=${c.id}`,
    byVendor: isAtlassian(c.author),
  }));
  const status = fields.status?.name ?? "unknown";
  const resolution = fields.resolution?.name;
  const lastStaffPost = posts.filter((p) => p.byVendor && p.text.length >= MIN_COMMENT_LENGTH).at(-1);
  return {
    key,
    board: project.board,
    industry: "AI, DevTools & Cloud Infra",
    platform: project.platform,
    title: fields.summary,
    text: description.text,
    url,
    author: fields.reporter?.displayName,
    byVendor: isAtlassian(fields.reporter),
    votes: fields.votes?.votes ?? 0,
    created: fields.created?.slice(0, 10),
    state: [`vendor status "${status}"`, ...(resolution ? [`closed as "${resolution}"`] : [])],
    settled: resolution ? (JIRA_DECLINED.test(resolution) ? null : `closed as "${resolution}"`) : JIRA_IN_THE_WORKS.test(status) ? `status "${status}"` : null,
    vendorNote: description.announcement ?? (lastStaffPost ? `${lastStaffPost.date}: ${lastStaffPost.text}` : null),
    posts,
  };
}

/** Jira wiki markup as plain text. A panel at the top of a request is the vendor's announcement, not the customer's text. */
export function readJiraMarkup(markup: string): { text: string; announcement: string | null } {
  let announcement: string | null = null;
  const body = markup.replace(/\{panel(:[^}]*)?\}([\s\S]*?)\{panel\}/g, (_match, attributes: string | undefined, inner: string) => {
    if (!/update|atlassian/i.test(`${attributes ?? ""} ${inner.slice(0, 120)}`)) return inner;
    const title = /title=([^|}]+)/.exec(attributes ?? "")?.[1];
    announcement ??= `${title ? `${title.trim()}: ` : ""}${plainJiraText(inner).replace(/\s+/g, " ")}`;
    return "\n";
  });
  return { text: plainJiraText(body), announcement };
}

function plainJiraText(markup: string): string {
  return markup
    .replace(/\r/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/![^!\s][^!\n]*!/g, " ")
    .replace(/\\?\{\{([^}]*)\}\}/g, "$1")
    .replace(/\{(?:\*|_|\+|\^|-|~|(?:color|code|noformat|quote|panel|expand)(?::[^}]*)?)\}/g, "")
    .replace(/\[~[^\]]*\]/g, "")
    .replace(/\[([^\]|\n]+)\|[^\]\n]*\]/g, "$1")
    .replace(/\[(https?:[^\]\n]+)\]/g, "$1")
    .replace(/^[ \t]*h[1-6]\.[ \t]*/gm, "")
    .replace(/^[ \t]*[#*-]+[ \t]+/gm, "")
    .replace(/(^|[\s(])[*_](\S(?:[^*_\n]*\S)?)[*_](?=[\s.,:;!?)]|$)/gm, "$1$2")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n[\s]*/g, "\n")
    .trim();
}

// ---------------------------------------------------------------------------
// Discourse boards with votes
// ---------------------------------------------------------------------------

const IDEAS_PER_BOARD = 3;
const MIN_BOARD_VOTES = 5;
/** Boards mark finished ideas with a tag, a closed topic or both. */
const DONE_TAG = /\b(?:launched|released|shipped|implemented|delivered|completed|done|planned|in-progress)\b/i;

type Board = CollectorContext["config"]["discourseForums"][number];

/** A few new requests, and the present state of those that were read longest ago. */
async function collectBoard(ctx: CollectorContext, board: Board): Promise<Entry[]> {
  const forum = discourse(board.baseUrl, ctx.config.userAgent);
  const host = new URL(board.baseUrl).host;
  const topics = new Map<number, DiscourseTopic>();
  for (const path of [`/c/${board.ideas}/l/top.json?period=yearly`, `/c/${board.ideas}.json?order=votes`]) {
    try {
      for (const topic of await forum.topics(path)) topics.set(topic.id, topic);
    } catch (error) {
      ctx.reportIssue(error);
    }
  }
  const read = async (id: string): Promise<Entry> => toEntry(toIdea(board, host, await forum.topic(id)));

  const open = [...topics.values()]
    .filter((t) => !t.pinned && !t.closed && !t.archived && (t.vote_count ?? 0) >= MIN_BOARD_VOTES && (t.last_posted_at ?? "") >= daysAgo(MAX_EVIDENCE_AGE_DAYS))
    .sort((a, b) => b.vote_count! - a.vote_count!);
  const known = await ctx.repo.listKnownItems("idea_boards", open.map((t) => `${host}:${t.id}`));
  const candidates = open.filter((t) => !known.has(`${host}:${t.id}`)).map((t) => String(t.id));
  const fresh: Entry[] = [];
  // Some turn out to have only replies by staff, so look a little further
  for (let i = 0; i < candidates.length && i < 3 * IDEAS_PER_BOARD && fresh.length < IDEAS_PER_BOARD; i += IDEAS_PER_BOARD) {
    const entries = await mapWithConcurrency(candidates.slice(i, i + IDEAS_PER_BOARD), 2, (id) =>
      read(id).catch((error: unknown) => {
        ctx.reportIssue(error);
        return null;
      }),
    );
    fresh.push(...entries.filter((e) => e !== null).filter(isUsable));
  }

  const stalest = (await listStored(ctx)).filter((key) => key.startsWith(`${host}:`)).slice(0, IDEAS_PER_BOARD);
  const refreshed = await mapWithConcurrency(stalest, 2, async (key) => {
    try {
      return await read(key.slice(host.length + 1));
    } catch (error) {
      // As long as the board itself can be read, a topic that cannot is gone
      if (topics.size > 0 && error instanceof HttpError && [403, 404, 410].includes(error.status)) await ctx.repo.settleRequest("idea_boards", key, "removed from the board");
      else ctx.reportIssue(error);
      return null;
    }
  });
  return [...fresh.slice(0, IDEAS_PER_BOARD), ...refreshed.filter((e) => e !== null)];
}

function toIdea(board: Board, host: string, topic: DiscourseTopic & { posts: DiscoursePost[] }): Idea {
  const url = `${board.baseUrl}/t/${topic.slug}/${topic.id}`;
  const [first, ...replies] = topic.posts;
  if (!first) throw new Error(`No posts in ${url}`);
  const posts = replies.map((p): IdeaPost => ({
    id: String(p.id),
    author: p.username,
    date: p.created_at?.slice(0, 10),
    text: postText(p),
    url: `${url}/${p.post_number}`,
    byVendor: isVendorPost(p),
  }));
  const lastStaffPost = posts.filter((p) => p.byVendor && p.text.length >= MIN_COMMENT_LENGTH).at(-1);
  const done = topicTags(topic).find((tag) => DONE_TAG.test(tag));
  return {
    key: `${host}:${topic.id}`,
    board: board.name,
    industry: board.industry,
    platform: board.product ?? host,
    title: topic.title,
    text: postText(first),
    url,
    author: first.username,
    byVendor: isVendorPost(first),
    votes: topic.vote_count ?? 0,
    created: topic.created_at?.slice(0, 10),
    state: [],
    settled: done ? `tagged "${done}"` : topic.closed || topic.archived ? "topic closed" : null,
    vendorNote: lastStaffPost ? `${lastStaffPost.date}: ${lastStaffPost.text}` : null,
    posts,
  };
}
