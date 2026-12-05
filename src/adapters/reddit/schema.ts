import { z } from 'zod';

/**
 * Tolerant Zod schemas for Reddit's `.json` endpoints.
 *
 * Reddit adds fields regularly and omits others depending on the post state
 * (deleted, locked, quarantined, ...), so every object is `.partial()` and
 * `.passthrough()`. The adapter only relies on the fields it actually reads.
 */

export const RedditMoreChildrenSchema = z
  .object({
    id: z.string(),
    parent_id: z.string(),
    depth: z.number(),
    children: z.array(z.string()),
  })
  .partial()
  .passthrough();

export type RedditMoreChildren = z.infer<typeof RedditMoreChildrenSchema>;

export const RedditCommentSchema = z
  .object({
    id: z.string(),
    parent_id: z.string(),
    body: z.string(),
    author: z.string().nullable(),
    created_utc: z.number(),
    score: z.number().nullable(),
    permalink: z.string(),
    is_submitter: z.boolean(),
    distinguished: z.string().nullable(),
    stickied: z.boolean(),
    depth: z.number(),
    /** A nested listing object, or `""` when there are no replies. */
    replies: z.unknown(),
    collapsed: z.boolean(),
    collapsed_because_crowd_control: z.boolean(),
    gildings: z.record(z.string(), z.unknown()),
  })
  .partial()
  .passthrough();

export type RedditComment = z.infer<typeof RedditCommentSchema>;

export const RedditCommentChildSchema = z.union([RedditMoreChildrenSchema, RedditCommentSchema]);

export type RedditCommentChild = z.infer<typeof RedditCommentChildSchema>;

export const RedditCommentThingSchema = z
  .object({
    kind: z.string(),
    data: RedditCommentChildSchema,
  })
  .partial()
  .passthrough();

export type RedditCommentThing = z.infer<typeof RedditCommentThingSchema>;

export const RedditCommentListingSchema = z
  .object({
    kind: z.string(),
    data: z
      .object({
        children: z.array(RedditCommentThingSchema),
        after: z.string().nullable(),
        before: z.string().nullable(),
      })
      .partial()
      .passthrough(),
  })
  .partial()
  .passthrough();

export type RedditCommentListing = z.infer<typeof RedditCommentListingSchema>;

export const RedditPostSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    selftext: z.string(),
    author: z.string().nullable(),
    created_utc: z.number(),
    score: z.number().nullable(),
    permalink: z.string(),
    subreddit: z.string(),
    subreddit_subscribers: z.number(),
    upvote_ratio: z.number(),
    over_18: z.boolean(),
    locked: z.boolean(),
    stickied: z.boolean(),
    link_flair_text: z.string().nullable(),
    is_self: z.boolean(),
    num_comments: z.number(),
    /** Present for link posts and crossposts. */
    url: z.string(),
    domain: z.string(),
    archived: z.boolean(),
    crosspost_parent: z.string(),
  })
  .partial()
  .passthrough();

export type RedditPost = z.infer<typeof RedditPostSchema>;

export const RedditPostThingSchema = z
  .object({
    kind: z.string(),
    data: RedditPostSchema,
  })
  .partial()
  .passthrough();

export const RedditPostListingSchema = z
  .object({
    kind: z.string(),
    data: z
      .object({
        children: z.array(RedditPostThingSchema),
        after: z.string().nullable(),
        before: z.string().nullable(),
      })
      .partial()
      .passthrough(),
  })
  .partial()
  .passthrough();

export type RedditPostListing = z.infer<typeof RedditPostListingSchema>;

/** Reddit returns `[postListing, commentListing]`. */
export const RedditPostResponseSchema = z.tuple([
  RedditPostListingSchema,
  RedditCommentListingSchema,
]);

export type RedditPostResponse = z.infer<typeof RedditPostResponseSchema>;
