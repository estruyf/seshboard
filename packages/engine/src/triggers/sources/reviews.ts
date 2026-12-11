import { reviewQuery, TRIGGER_ISSUE_LIMIT, type PrItem, type TriggerSource } from '@seshboard/protocol';
import { bothEnds, json, readFailure, type GhRun, type ListRead, type SourceRead } from './gh.ts';

/**
 * Reviews for you: the open pull requests that ask the trigger's reviewer for a review, with its label, or both, as
 * `gh pr list` gives them (one GitHub search does the filtering). Like issues, who opened them is read apart
 * (`readAssociations` with `pullRequest`), only for the ones a check might start. With the reviewer's `login`, each
 * also says when they last reviewed it and whether it asks them now (`PrItem.reviewer`).
 */
export function readReviewRequests(gh: GhRun, root: string, source: TriggerSource, login: string | null = null): Promise<SourceRead<ListRead<PrItem>>> {
  return bothEnds((order) => readReviewRequestsIn(gh, root, source, order, login), (pr) => String(pr.number), TRIGGER_ISSUE_LIMIT);
}

/** What a pull request says of `login`: when their last review was submitted, and whether it asks them by name. */
export function reviewerOf(pr: Record<string, unknown>, login: string): NonNullable<PrItem['reviewer']> {
  const same = (value: unknown) => typeof value === 'string' && value.toLowerCase() === login.toLowerCase();
  const list = (value: unknown) => (Array.isArray(value) ? value : []) as Array<Record<string, unknown> | null>;
  let reviewedAt: number | null = null;
  for (const review of list(pr.latestReviews)) {
    if (!review || !same((review.author as { login?: unknown } | null)?.login)) continue;
    const at = typeof review.submittedAt === 'string' ? Date.parse(review.submittedAt) : NaN;
    if (Number.isFinite(at) && (reviewedAt === null || at > reviewedAt)) reviewedAt = at;
  }
  return { reviewedAt, requested: list(pr.reviewRequests).some((r) => !!r && same(r.login)) };
}

async function readReviewRequestsIn(gh: GhRun, root: string, source: TriggerSource, order: 'oldest' | 'newest', reviewerLogin: string | null): Promise<SourceRead<PrItem[]>> {
  const result = await gh(reviewQuery({ source }, order), root, 20_000);
  if (result.code !== 0 || result.missing) return readFailure(result);
  const raw = json(result.stdout);
  if (!Array.isArray(raw)) return { ok: false, message: "gh's answer didn't read", rateLimited: false };
  const login = (value: unknown) => (value && typeof (value as { login?: unknown }).login === 'string' ? { login: (value as { login: string }).login } : null);
  const prs = raw.flatMap((r): PrItem[] => {
    const pr = r as Record<string, unknown> | null;
    if (!pr || typeof pr.number !== 'number' || typeof pr.title !== 'string' || typeof pr.url !== 'string' || typeof pr.headRefName !== 'string' || !pr.headRefName) return [];
    const labels = Array.isArray(pr.labels) ? pr.labels.flatMap((l) => (typeof (l as { name?: unknown })?.name === 'string' ? [{ name: (l as { name: string }).name }] : [])) : [];
    return [
      {
        number: pr.number,
        title: pr.title,
        url: pr.url,
        labels,
        author: login(pr.author),
        body: typeof pr.body === 'string' ? pr.body : null,
        createdAt: typeof pr.createdAt === 'string' ? pr.createdAt : undefined,
        updatedAt: typeof pr.updatedAt === 'string' ? pr.updatedAt : undefined,
        headRefName: pr.headRefName,
        baseRefName: typeof pr.baseRefName === 'string' ? pr.baseRefName : undefined,
        headRefOid: typeof pr.headRefOid === 'string' ? pr.headRefOid : undefined,
        isCrossRepository: pr.isCrossRepository === true,
        headRepositoryOwner: login(pr.headRepositoryOwner),
        ...(reviewerLogin ? { reviewer: reviewerOf(pr, reviewerLogin) } : {}),
      },
    ];
  });
  return { ok: true, value: prs };
}

/** A pull request's text, comments and reviews so far, for what its review session reads. */
export async function readPullRequest(
  gh: GhRun,
  root: string,
  number: number,
): Promise<SourceRead<{ body: string; comments: Array<{ author: string | null; body: string }>; reviews: Array<{ author: string | null; state: string; body: string }> }>> {
  const result = await gh(['pr', 'view', String(number), '--json', 'body,comments,reviews'], root, 20_000);
  if (result.code !== 0 || result.missing) return readFailure(result);
  const raw = json(result.stdout) as { body?: unknown; comments?: unknown; reviews?: unknown } | null;
  if (!raw) return { ok: false, message: "gh's answer didn't read", rateLimited: false };
  const list = (value: unknown) => (Array.isArray(value) ? value : []) as Array<Record<string, unknown>>;
  const who = (item: Record<string, unknown>) => (typeof (item.author as { login?: unknown } | null)?.login === 'string' ? (item.author as { login: string }).login : null);
  return {
    ok: true,
    value: {
      body: typeof raw.body === 'string' ? raw.body : '',
      comments: list(raw.comments).flatMap((c) => (typeof c.body === 'string' ? [{ author: who(c), body: c.body }] : [])),
      reviews: list(raw.reviews).flatMap((r) => (typeof r.state === 'string' ? [{ author: who(r), state: r.state, body: typeof r.body === 'string' ? r.body : '' }] : [])),
    },
  };
}

/** A pull request as it is now, read again before its waiting review starts: open, merged or closed, a draft, and who it asks. */
export interface PrNow extends PrItem {
  /** `open`, `closed` or `merged`. */
  state: string;
  isDraft: boolean;
  /** The people it asks for a review, and how many teams. */
  requested: { logins: string[]; teams: number };
}

/** Reads a pull request again before its waiting review starts (never from the last minute's answer). */
export async function readPullRequestNow(gh: GhRun, root: string, number: number): Promise<SourceRead<PrNow>> {
  const fields = 'number,title,url,labels,author,body,createdAt,updatedAt,headRefName,baseRefName,headRefOid,isCrossRepository,headRepositoryOwner,state,isDraft,reviewRequests';
  const result = await gh(['pr', 'view', String(number), '--json', fields], root, 20_000);
  if (result.code !== 0 || result.missing) return readFailure(result);
  const pr = json(result.stdout) as Record<string, unknown> | null;
  if (!pr || typeof pr.title !== 'string' || typeof pr.url !== 'string' || typeof pr.headRefName !== 'string') return { ok: false, message: "gh's answer didn't read", rateLimited: false };
  const login = (value: unknown) => (value && typeof (value as { login?: unknown }).login === 'string' ? { login: (value as { login: string }).login } : null);
  const requests = (Array.isArray(pr.reviewRequests) ? pr.reviewRequests : []) as Array<Record<string, unknown>>;
  return {
    ok: true,
    value: {
      number: typeof pr.number === 'number' ? pr.number : number,
      title: pr.title,
      url: pr.url,
      labels: Array.isArray(pr.labels) ? pr.labels.flatMap((l) => (typeof (l as { name?: unknown })?.name === 'string' ? [{ name: (l as { name: string }).name }] : [])) : [],
      author: login(pr.author),
      body: typeof pr.body === 'string' ? pr.body : null,
      createdAt: typeof pr.createdAt === 'string' ? pr.createdAt : undefined,
      updatedAt: typeof pr.updatedAt === 'string' ? pr.updatedAt : undefined,
      headRefName: pr.headRefName,
      baseRefName: typeof pr.baseRefName === 'string' ? pr.baseRefName : undefined,
      headRefOid: typeof pr.headRefOid === 'string' ? pr.headRefOid : undefined,
      isCrossRepository: pr.isCrossRepository === true,
      headRepositoryOwner: login(pr.headRepositoryOwner),
      state: typeof pr.state === 'string' ? pr.state.toLowerCase() : 'open',
      isDraft: pr.isDraft === true,
      requested: {
        logins: requests.flatMap((r) => (typeof r.login === 'string' ? [r.login] : [])),
        teams: requests.filter((r) => typeof r.login !== 'string').length,
      },
    },
  };
}
