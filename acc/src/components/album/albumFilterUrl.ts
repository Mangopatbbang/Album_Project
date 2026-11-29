/**
 * 음반고 필터 ↔ 주소(URL) 변환 — 순수 함수만 (테스트 가능).
 *
 * 원칙 (docs/features.md "음반고 필터 주소 유지"):
 * - 모든 필터를 주소에 담는다 → 다른 화면에 갔다가 뒤로가기로 돌아오면 그대로 복원.
 * - 기본값은 주소에서 뺀다 → 필터가 없으면 그냥 /albums.
 * - 주소 키는 기존 링크와 호환: search·genre·score·scoreUserId (+ region·sort·unrated 추가).
 * - 로그인 전용 필터(미청음·내 점수·내 평점 정렬)는 여기서 거르지 않는다 —
 *   로그인 확인이 끝난 뒤 AlbumList가 비로그인일 때만 조용히 뺀다 (로딩 중 오판 방지).
 */

export type AlbumFilters = {
  search: string;
  genre: string;
  region: string;
  sort: string;
  unrated: boolean;
  myScore: number | null;
  /** 남의 점수로 거를 때 그 유저 id (프로필 점수 분포에서 진입). 없으면 내 점수 */
  scoreUserId: string | null;
};

export const DEFAULT_FILTERS: AlbumFilters = {
  search: "",
  genre: "",
  region: "",
  sort: "newest",
  unrated: false,
  myScore: null,
  scoreUserId: null,
};

export const ALBUMS_PATH = "/albums";

const VALID_SORTS = ["newest", "oldest", "release_desc", "release_asc", "avg_desc", "avg_asc", "title", "my_desc", "my_asc"];
const VALID_REGIONS = ["국내", "해외"];

export const isMySort = (sort: string) => sort === "my_desc" || sort === "my_asc";

/** 필터끼리 서버에서 충돌하는 조합 정리 — 핸들러들과 같은 규칙 */
export function normalizeFilters(f: AlbumFilters): AlbumFilters {
  const out = { ...f };
  if (out.myScore === null) out.scoreUserId = null;
  if (out.myScore !== null) out.unrated = false; // 점수 필터 ↔ 미청음: 점수 우선
  if (isMySort(out.sort) && (out.myScore !== null || out.unrated)) out.sort = "newest"; // 내 평점 정렬 ↔ 점수·미청음
  return out;
}

type ParamsLike = { get(name: string): string | null };

/** 주소 → 필터 (잘못된 값은 기본값으로) */
export function parseFilters(params: ParamsLike): AlbumFilters {
  const sort = params.get("sort") ?? "";
  const region = params.get("region") ?? "";
  const scoreRaw = Number(params.get("score"));
  const myScore = Number.isInteger(scoreRaw) && scoreRaw >= 1 && scoreRaw <= 8 ? scoreRaw : null;
  return normalizeFilters({
    search: params.get("search") ?? "",
    genre: params.get("genre") ?? "",
    region: VALID_REGIONS.includes(region) ? region : "",
    sort: VALID_SORTS.includes(sort) ? sort : "newest",
    unrated: params.get("unrated") === "1",
    myScore,
    scoreUserId: params.get("scoreUserId") || null,
  });
}

/** 필터 → 주소 쿼리 (기본값 생략, 키 순서 고정 → 같은 필터는 항상 같은 문자열) */
export function buildFilterQuery(f: AlbumFilters): string {
  const q = new URLSearchParams();
  if (f.search) q.set("search", f.search);
  if (f.genre) q.set("genre", f.genre);
  if (f.region) q.set("region", f.region);
  if (f.sort !== "newest") q.set("sort", f.sort);
  if (f.unrated) q.set("unrated", "1");
  if (f.myScore !== null) {
    q.set("score", String(f.myScore));
    if (f.scoreUserId) q.set("scoreUserId", f.scoreUserId);
  }
  return q.toString();
}

/** 로그인해야 의미 있는 필터가 들어 있는지 (남의 점수 필터는 비로그인도 가능) */
export function hasLoginOnlyFilters(f: AlbumFilters): boolean {
  return f.unrated || isMySort(f.sort) || (f.myScore !== null && !f.scoreUserId);
}

/** 비로그인일 때: 로그인 전용 필터만 빼고 나머지는 유지 */
export function stripLoginOnlyFilters(f: AlbumFilters): AlbumFilters {
  return normalizeFilters({
    ...f,
    unrated: false,
    sort: isMySort(f.sort) ? "newest" : f.sort,
    myScore: f.scoreUserId ? f.myScore : null,
  });
}

/** 지금 히스토리 항목이 모달·시트가 쌓은 항목인지 (그 위에선 주소를 고치지 않고 미뤄둔다) */
export function isOverlayHistoryEntry(state: unknown): boolean {
  if (!state || typeof state !== "object") return false;
  const s = state as Record<string, unknown>;
  return !!(s.modalOpen || s.filterOpen || s.sheetOpen || s.__overlay != null);
}
