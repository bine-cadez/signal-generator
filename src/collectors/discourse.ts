import { fetchJson } from "../utils/http.js";
import { stripHtml } from "../utils/text.js";

export interface DiscourseTopic {
  id: number;
  title: string;
  slug: string;
  posts_count?: number;
  /** Higher than the number of posts when some were deleted. */
  highest_post_number?: number;
  views?: number;
  like_count?: number;
  /** Only on boards with voting. */
  vote_count?: number;
  /** Older versions send names, newer ones send objects. */
  tags?: Array<string | { name?: string }>;
  pinned?: boolean;
  closed?: boolean;
  archived?: boolean;
  created_at?: string;
  last_posted_at?: string;
}

export interface DiscoursePost {
  id: number;
  post_number: number;
  username?: string;
  staff?: boolean;
  user_title?: string | null;
  primary_group_name?: string | null;
  created_at?: string;
  cooked?: string;
}

/** Public JSON of a Discourse forum. Only public addresses are ever fetched. */
export function discourse(baseUrl: string, userAgent: string) {
  const get = <T>(path: string) => fetchJson<T>(`${baseUrl}${path}`, { userAgent, publicOnly: true });
  type Page = { post_stream?: { posts?: DiscoursePost[] } };
  const posts = async (path: string) => (await get<Page>(path)).post_stream?.posts ?? [];
  return {
    posts,
    async topics(path: string): Promise<DiscourseTopic[]> {
      return (await get<{ topic_list?: { topics?: DiscourseTopic[] } }>(path)).topic_list?.topics ?? [];
    },
    /** The topic as it is now, with its first and its last page of posts. */
    async topic(id: number | string): Promise<DiscourseTopic & { posts: DiscoursePost[] }> {
      const { post_stream, ...topic } = await get<DiscourseTopic & Page>(`/t/${id}.json`);
      const first = post_stream?.posts ?? [];
      const later = (topic.posts_count ?? 0) > first.length ? await posts(`/t/${id}/${topic.highest_post_number ?? topic.posts_count}.json`) : [];
      return { ...topic, posts: [...new Map([...first, ...later].map((p) => [p.id, p])).values()] };
    },
  };
}

export function topicTags(topic: DiscourseTopic): string[] {
  return (topic.tags ?? []).map((t) => (typeof t === "string" ? t : (t.name ?? "")));
}

const VENDOR_BADGE = /partner|staff|employee|agency|expert|moderator/i;

export function isVendorPost(post: DiscoursePost): boolean {
  return Boolean(post.staff) || VENDOR_BADGE.test(`${post.primary_group_name ?? ""} ${post.user_title ?? ""}`);
}

export function postText(post: DiscoursePost): string {
  // Quoted posts are somebody else's words
  return stripHtml((post.cooked ?? "").replace(/<aside[\s\S]*?<\/aside>/g, " "));
}
