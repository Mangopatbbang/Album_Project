"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import Link from "next/link";
import { useSearchParams, usePathname } from "next/navigation";
import AlbumCard from "./AlbumCard";
import AlbumAddModal from "./AlbumAddModal";
import { AlbumWithRatings } from "@/types";
import { useAuth } from "@/context/AuthContext";
import { useUsers } from "@/context/UsersContext";
import Spinner from "@/components/ui/Spinner";
import { trackSearch, trackFeatureClick } from "@/lib/track";
import FilterSelect from "@/components/ui/FilterSelect";
import AlbumFilterSheet from "./AlbumFilterSheet";
import { useBlockedAction } from "@/hooks/useBlockedAction";
import {
  type AlbumFilters, ALBUMS_PATH, DEFAULT_FILTERS, isMySort, normalizeFilters, parseFilters, buildFilterQuery,
  hasLoginOnlyFilters, stripLoginOnlyFilters,
} from "./albumFilterUrl";
import { isOverlayHistoryState } from "@/lib/overlayStack";

type Props = {
  initialAlbums: AlbumWithRatings[];
  initialHasMore: boolean;
  initialNextOffset: number | null;
  genres: string[];
};

const BASE_SORT_OPTIONS = [
  { value: "newest", label: "아카이빙 최신순" },
  { value: "oldest", label: "아카이빙 오래된순" },
  { value: "release_desc", label: "발매일 최신순" },
  { value: "release_asc", label: "발매일 오래된순" },
  { value: "avg_desc", label: "평점 높은순" },
  { value: "avg_asc", label: "평점 낮은순" },
  { value: "title", label: "가나다순" },
];

const MY_SORT_OPTIONS = [
  { value: "my_desc", label: "내 평점 높은순" },
  { value: "my_asc", label: "내 평점 낮은순" },
];

export default function AlbumList({
  initialAlbums,
  initialHasMore,
  initialNextOffset,
  genres,
}: Props) {
  const { profile, loading: authLoading } = useAuth();
  const { triggerBlock } = useBlockedAction();
  const { getUserById } = useUsers();
  const searchParams = useSearchParams();
  const pathname = usePathname();

  // 필터는 전부 주소(URL)에 담긴다 — 첫 화면은 주소에서 복원 (albumFilterUrl.ts)
  // useState 초기값으로만 쓰므로 첫 렌더에 한 번만 파싱
  const [initialFilters] = useState(() => parseFilters(searchParams));
  const initialQuery = buildFilterQuery(initialFilters);

  // URL 필터 있으면 서버 초기값(무필터) 대신 빈 상태로 시작 — 깜빡임 방지
  const hasUrlFilters = initialQuery !== "";

  const [albums, setAlbums] = useState<AlbumWithRatings[]>(hasUrlFilters ? [] : initialAlbums);
  const [showAddModal, setShowAddModal] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [hasMore, setHasMore] = useState(hasUrlFilters ? false : initialHasMore);
  const [nextOffset, setNextOffset] = useState<number | null>(hasUrlFilters ? null : initialNextOffset);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);

  const [search, setSearch] = useState(initialFilters.search);
  const [genre, setGenre] = useState(initialFilters.genre);
  const [region, setRegion] = useState(initialFilters.region);
  const [sort, setSort] = useState(initialFilters.sort);
  const [unrated, setUnrated] = useState(initialFilters.unrated);
  const [myScore, setMyScore] = useState<number | null>(initialFilters.myScore);
  const [scoreUserId, setScoreUserId] = useState<string | null>(initialFilters.scoreUserId);
  // 지금 화면의 필터 한 묶음 (핸들러는 여기서 바꿀 부분만 덮어써 commitFilters로 넘긴다)
  const filters: AlbumFilters = { search, genre, region, sort, unrated, myScore, scoreUserId };
  const filtersRef = useRef(filters);
  useEffect(() => { filtersRef.current = filters; });
  // 이 화면이 마지막으로 주소에 쓴 쿼리 — 주소가 이것과 다르면 바깥에서 바뀐 것 (탭 재클릭·장르 링크·뒤로가기)
  const lastWrittenQueryRef = useRef(initialQuery);
  // 모달·시트 위라 주소에 못 쓰고 미뤄둔 쿼리 — 원래 항목으로 돌아오면 반영
  const pendingQueryRef = useRef<string | null>(null);
  // 로그인 여부 (주소 반영 콜백에서 최신값 참조용)
  const authRef = useRef({ loading: authLoading, loggedIn: !!profile });
  useEffect(() => { authRef.current = { loading: authLoading, loggedIn: !!profile }; });
  const [filterLoading, setFilterLoading] = useState(hasUrlFilters);
  const [navigatingAlbumId, setNavigatingAlbumId] = useState<string | null>(null);
  const navigatingClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchControllerRef = useRef<AbortController | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  // 필터 변경 시 진행 중인 loadMore 응답을 폐기하기 위한 세대 카운터
  const filterGenRef = useRef(0);
  // 클라이언트 검색 결과 캐시 (세션 내 동일 조건 재검색 즉시 반환)
  const searchCacheRef = useRef(new Map<string, { items: AlbumWithRatings[]; hasMore: boolean; nextOffset: number | null }>());

  const sortOptions = profile
    ? [...BASE_SORT_OPTIONS, ...MY_SORT_OPTIONS]
    : BASE_SORT_OPTIONS;

  const activeFilterCount = [
    genre !== "",
    region !== "",
    sort !== "newest",
    unrated,
    myScore !== null,
  ].filter(Boolean).length;

  const fetchAlbums = useCallback(
    async (params: { search: string; genre: string; region: string; sort: string; unrated: boolean; myScore: number | null; scoreUserId?: string | null; offset?: number; signal?: AbortSignal }) => {
      const q = new URLSearchParams();
      if (params.search) q.set("search", params.search);
      if (params.genre) q.set("genre", params.genre);
      if (params.region) q.set("region", params.region);
      q.set("sort", params.sort);
      if (params.unrated && profile) {
        q.set("unrated", "true");
        q.set("userId", profile.id);
      }
      if (params.myScore) {
        // scoreUserId가 있으면 해당 유저 기준, 없으면 로그인 유저 기준
        const uid = params.scoreUserId ?? (profile?.id ?? null);
        if (uid) {
          q.set("myScore", String(params.myScore));
          q.set("userId", uid);
        }
      }
      if ((params.sort === "my_desc" || params.sort === "my_asc") && profile) {
        q.set("userId", profile.id);
      }
      if (params.offset) q.set("offset", String(params.offset));

      const res = await fetch(`/api/albums?${q.toString()}`, { signal: params.signal });
      return res.json() as Promise<{
        items: AlbumWithRatings[];
        hasMore: boolean;
        nextOffset: number | null;
      }>;
    },
    [profile]
  );

  const handleFilter = useCallback(
    async (f: AlbumFilters) => {
      // 이전 진행 중인 요청 취소 (브라우저 connection slot 즉시 반환)
      fetchControllerRef.current?.abort();
      const controller = new AbortController();
      fetchControllerRef.current = controller;

      // 세대 증가: 진행 중인 loadMore 응답 무효화 (캐시 히트 시에도 필요)
      filterGenRef.current += 1;

      // 클라이언트 캐시 체크 — 모든 필터 조합 키 포함
      const cacheKey = `${f.search}|${f.genre}|${f.region}|${f.sort}|${f.unrated}|${f.myScore ?? ""}|${f.scoreUserId ?? ""}`;
      const cached = searchCacheRef.current.get(cacheKey);
      if (cached) {
        setAlbums(cached.items);
        setHasMore(cached.hasMore);
        setNextOffset(cached.nextOffset);
        setFilterLoading(false);
        setFetchError(false);
        setLoading(false);
        return;
      }

      setLoading(true);
      setFilterLoading(true);
      try {
        const data = await fetchAlbums({ ...f, signal: controller.signal });
        if (controller.signal.aborted) return; // 취소된 요청 결과 무시
        setAlbums(data.items ?? []);
        setHasMore(data.hasMore ?? false);
        setNextOffset(data.nextOffset ?? null);
        setFetchError(false);

        // 캐시 저장 (최대 30 엔트리, LRU-like: 초과 시 가장 오래된 항목 제거)
        if (searchCacheRef.current.size >= 30) {
          const oldest = searchCacheRef.current.keys().next().value;
          if (oldest !== undefined) searchCacheRef.current.delete(oldest);
        }
        searchCacheRef.current.set(cacheKey, {
          items: data.items ?? [],
          hasMore: data.hasMore ?? false,
          nextOffset: data.nextOffset ?? null,
        });
      } catch (e) {
        if (controller.signal.aborted) return; // AbortError — 정상 취소, UI 변경 없음
        setAlbums([]);
        setFetchError(true);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setFilterLoading(false);
        }
      }
    },
    [fetchAlbums]
  );

  const handleLoadMore = useCallback(async () => {
    if (!hasMore || loading) return;
    const gen = filterGenRef.current;
    setLoading(true);
    setLoadMoreError(false);
    try {
      const data = await fetchAlbums({ search, genre, region, sort, unrated, myScore, scoreUserId, offset: nextOffset ?? 0 });
      // 필터가 변경되었으면 이 응답은 구버전 — 무시
      if (filterGenRef.current !== gen) return;
      if (!data.items) return;
      setAlbums((prev) => {
        const existingIds = new Set(prev.map((a) => a.id));
        const newItems = data.items.filter((a) => !existingIds.has(a.id));
        return [...prev, ...newItems];
      });
      setHasMore(data.hasMore);
      setNextOffset(data.nextOffset);
    } catch {
      if (filterGenRef.current === gen) setLoadMoreError(true);
    } finally {
      // stale 응답이면 loading 해제를 handleFilter에 맡김
      // (여기서 해제하면 handleFilter 진행 중에 loading=false → loadMore 재발동 위험)
      if (filterGenRef.current === gen) setLoading(false);
    }
  }, [hasMore, loading, fetchAlbums, search, genre, region, sort, unrated, myScore, scoreUserId, nextOffset]);

  // ── 필터 ↔ 주소 동기화 ──
  // 필터를 바꿀 때마다 주소를 "교체"(replaceState) — 뒤로가기 기록은 쌓지 않고, 서버 왕복도 없다.
  // 모달·시트가 쌓은 히스토리 항목 위에서는 쓰지 않고 미뤄뒀다가, 원래 항목으로 돌아오면 반영
  // (시트 안에서 바꾼 필터가 시트를 닫는 순간 옛 주소로 되돌아가지 않게).
  const writeFilterUrl = useCallback((f: AlbumFilters) => {
    const q = buildFilterQuery(f);
    if (window.location.pathname !== ALBUMS_PATH || isOverlayHistoryState(window.history.state)) {
      pendingQueryRef.current = q;
      return;
    }
    pendingQueryRef.current = null;
    lastWrittenQueryRef.current = q;
    const url = q ? `${ALBUMS_PATH}?${q}` : ALBUMS_PATH;
    if (window.location.pathname + window.location.search !== url) {
      // Next 내부 키(__NA 등)는 빼고 넘긴다 — 들어 있으면 Next가 "자기 호출"로 보고 라우터 주소 동기화를 건너뜀
      // (빠진 키는 Next가 현재 항목에서 다시 복사해 넣음)
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { __NA, __PRIVATE_NEXTJS_INTERNALS_TREE, ...rest } = (window.history.state ?? {}) as Record<string, unknown>;
      window.history.replaceState(Object.keys(rest).length ? rest : null, "", url);
    }
  }, []);

  /** 필터 확정: 화면 상태 + 목록 조회 + 주소. 모든 필터 변경은 여기로 */
  const commitFilters = useCallback((next: AlbumFilters, opts: { writeUrl?: boolean } = {}) => {
    const f = normalizeFilters(next);
    if (debounceRef.current) { clearTimeout(debounceRef.current); debounceRef.current = null; } // 대기 중인 검색 반영은 f에 이미 포함
    setSearch(f.search);
    setGenre(f.genre);
    setRegion(f.region);
    setSort(f.sort);
    setUnrated(f.unrated);
    setMyScore(f.myScore);
    setScoreUserId(f.scoreUserId);
    filtersRef.current = f;
    handleFilter(f);
    if (opts.writeUrl !== false) writeFilterUrl(f);
  }, [handleFilter, writeFilterUrl]);

  /** 주소가 바뀌었을 때(이 화면이 쓴 게 아닐 때) 화면을 주소에 맞춘다 */
  const reconcileWithUrl = useCallback(() => {
    if (window.location.pathname !== ALBUMS_PATH) return; // 앨범 모달이 위에 떠 있는 동안 등
    if (isOverlayHistoryState(window.history.state)) return;
    const incoming = parseFilters(new URLSearchParams(window.location.search));
    const incomingQuery = buildFilterQuery(incoming);
    if (incomingQuery === lastWrittenQueryRef.current) {
      // 원래 항목으로 돌아옴 — 모달·시트 위에서 바꾼 필터가 있으면 이제 주소에 반영
      if (pendingQueryRef.current !== null) writeFilterUrl(filtersRef.current);
      return;
    }
    // 바깥에서 바뀜: 음반고 탭 재클릭(→ 새로 시작), 앨범 모달의 장르 링크, 뒤로가기 등
    pendingQueryRef.current = null;
    lastWrittenQueryRef.current = incomingQuery;
    // 비로그인으로 확정된 상태면 로그인 전용 필터는 조용히 빼고 주소도 맞춘다
    const { loading, loggedIn } = authRef.current;
    if (!loading && !loggedIn && hasLoginOnlyFilters(incoming)) {
      commitFilters(stripLoginOnlyFilters(incoming));
      return;
    }
    commitFilters(incoming, { writeUrl: false });
  }, [commitFilters, writeFilterUrl]);

  useEffect(() => {
    reconcileWithUrl();
  }, [searchParams, reconcileWithUrl]);

  // 시트·모달이 같은 주소의 히스토리 항목을 닫을 땐 searchParams가 안 바뀜 → popstate로 직접 확인
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const onPop = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => reconcileWithUrl(), 0); // 라우터가 popstate를 먼저 처리하게
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (t) clearTimeout(t);
    };
  }, [reconcileWithUrl]);

  // 첫 조회 + 로그인 전용 필터 처리
  // 미청음·내 점수·내 평점 정렬은 로그인 여부가 확정될 때까지 기다렸다가, 비로그인이면 그 필터만 조용히 뺀다
  // (로그아웃했을 때도 같은 처리)
  const initialFetchDoneRef = useRef(false);
  useEffect(() => {
    const f = filtersRef.current;
    const needsLogin = hasLoginOnlyFilters(f);
    if (needsLogin && authLoading) return;
    if (needsLogin && !profile) {
      initialFetchDoneRef.current = true;
      commitFilters(stripLoginOnlyFilters(f));
      return;
    }
    if (!initialFetchDoneRef.current) {
      initialFetchDoneRef.current = true;
      if (buildFilterQuery(f) !== "") handleFilter(f);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, profile?.id]);

  // 무한 스크롤: sentinel이 뷰포트에 들어오면 자동 로드
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => { if (entries[0].isIntersecting) handleLoadMore(); },
      { rootMargin: "200px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [handleLoadMore]);

  // 모달 네비게이션: pathname이 /album/... 으로 바뀌면 스켈레톤을 모달 애니메이션 후 제거
  const prevPathnameRef = useRef(pathname);
  useEffect(() => {
    if (pathname !== prevPathnameRef.current) {
      prevPathnameRef.current = pathname;
      if (navigatingClearRef.current) clearTimeout(navigatingClearRef.current);
      // 모달 backdropIn 0.18s 완료 후 제거 (그 전까지 스켈레톤이 뒤에서 자연스럽게 덮임)
      navigatingClearRef.current = setTimeout(() => setNavigatingAlbumId(null), 220);
    }
  }, [pathname]);

  // 로그인/로그아웃 시 캐시 초기화 (사용자별 필터 결과 오염 방지)
  useEffect(() => {
    searchCacheRef.current.clear();
  }, [profile?.id]);

  // 앨범 추가 모달 닫힐 때 캐시 초기화 + 목록 갱신
  const prevShowAddModalRef = useRef(false);
  const albumAddedRef = useRef(false);
  useEffect(() => {
    if (prevShowAddModalRef.current && !showAddModal) {
      searchCacheRef.current.clear();
      if (albumAddedRef.current) {
        albumAddedRef.current = false;
        handleFilter(filtersRef.current);
      }
    }
    prevShowAddModalRef.current = showAddModal;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAddModal]);

  // 앨범 모달에서 평점/삭제 시 로컬 상태 + 캐시 동기화
  useEffect(() => {
    const handleUpdated = (e: Event) => {
      const { albumId, data } = (e as CustomEvent<{ albumId: string; data: AlbumWithRatings }>).detail;
      setAlbums((prev) => prev.map((a) => (a.id === albumId ? { ...data } : a)));
      // 캐시 엔트리의 해당 앨범도 최신 데이터로 교체
      searchCacheRef.current.forEach((cached, key) => {
        searchCacheRef.current.set(key, {
          ...cached,
          items: cached.items.map((a) => (a.id === albumId ? { ...data } : a)),
        });
      });
    };
    const handleDeleted = (e: Event) => {
      const { albumId } = (e as CustomEvent<{ albumId: string }>).detail;
      setAlbums((prev) => prev.filter((a) => a.id !== albumId));
      // 해당 앨범이 포함된 캐시 엔트리는 무효화
      searchCacheRef.current.forEach((cached, key) => {
        if (cached.items.some((a) => a.id === albumId)) {
          searchCacheRef.current.delete(key);
        }
      });
    };
    window.addEventListener("album-updated", handleUpdated);
    window.addEventListener("album-deleted", handleDeleted);
    return () => {
      window.removeEventListener("album-updated", handleUpdated);
      window.removeEventListener("album-deleted", handleDeleted);
    };
  }, []);

  const handleSearchChange = (val: string) => {
    setSearch(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      // 300ms 사이 다른 필터를 바꿨으면 그쪽 commit이 이 타이머를 이미 취소함 → 여기선 항상 최신 필터 기준
      commitFilters({ ...filtersRef.current, search: val });
    }, 300);
  };

  const handleGenreChange = (val: string) => {
    const next = genre === val ? "" : val;
    trackFeatureClick("음반고_장르필터", next || "전체");
    window.scrollTo(0, 0);
    commitFilters({ ...filters, genre: next });
  };

  const handleRegionChange = (val: string) => {
    const next = region === val ? "" : val;
    trackFeatureClick("음반고_지역필터", next || "전체");
    window.scrollTo(0, 0);
    commitFilters({ ...filters, region: next });
  };

  const handleSortChange = (val: string) => {
    // 내 평점 정렬은 점수 필터·미청음과 API에서 충돌 → 방금 고른 정렬을 우선하고 나머지를 해제
    const mine = isMySort(val);
    window.scrollTo(0, 0);
    commitFilters({
      ...filters,
      sort: val,
      myScore: mine ? null : myScore,
      scoreUserId: mine ? null : scoreUserId,
      unrated: mine ? false : unrated,
    });
  };

  const handleUnratedToggle = () => {
    const next = !unrated;
    trackFeatureClick("음반고_미청음", next ? "켜짐" : "꺼짐");
    window.scrollTo(0, 0);
    // 켜면 점수 필터 해제 · 내 평점 정렬은 normalizeFilters가 기본 정렬로
    commitFilters({
      ...filters,
      unrated: next,
      myScore: next ? null : myScore,
      scoreUserId: next ? null : scoreUserId,
    });
  };

  /** 점수 필터 설정/해제 — 남의 점수 필터를 보던 중이면 그 유저 기준 유지 */
  const applyScoreFilter = (score: number | null) => {
    window.scrollTo(0, 0);
    // 미청음 해제 · 내 평점 정렬은 normalizeFilters가 기본 정렬로 (API 충돌 방지)
    commitFilters({ ...filters, unrated: false, myScore: score, scoreUserId: score === null ? null : scoreUserId });
  };

  const handleScoreFilter = (score: number) => {
    applyScoreFilter(myScore === score ? null : score);
  };

  const handleReset = () => {
    // 검색어는 유지, 나머지 필터만 초기화
    commitFilters({ ...DEFAULT_FILTERS, search });
  };

  const clearScoreFilter = () => {
    commitFilters({ ...filters, myScore: null, scoreUserId: null });
  };

  type Chip = { key: string; label: string; onRemove: () => void };
  const activeChips: Chip[] = [
    ...(genre ? [{ key: "genre", label: genre, onRemove: () => handleGenreChange("") }] : []),
    ...(region ? [{ key: "region", label: region, onRemove: () => handleRegionChange("") }] : []),
    ...(sort !== "newest" ? [{ key: "sort", label: sortOptions.find((o) => o.value === sort)?.label ?? sort, onRemove: () => handleSortChange("newest") }] : []),
    ...(unrated ? [{ key: "unrated", label: "미청음", onRemove: handleUnratedToggle }] : []),
    ...(myScore !== null ? [{
      key: "score",
      label: scoreUserId
        ? `${getUserById(scoreUserId)?.display_name ?? scoreUserId}님의 ${myScore}점`
        : `내 ${myScore}점`,
      onRemove: clearScoreFilter,
    }] : []),
  ];

return (
    <>
      {/* ── 필터 바 ── */}
      <div
        data-tour="albums-filter"
        className="sticky top-0 sm:top-[52px] z-40"
        style={{
          backgroundColor: "var(--bg)",
          borderBottom: "1px solid var(--border)",
          marginBottom: 28,
          isolation: "isolate",
        }}
      >
        {/* ── 모바일 (sm:hidden): 1줄 콤팩트 바 + 활성 필터 칩 ── */}
        <div className="sm:hidden" style={{ paddingTop: 10, paddingBottom: 10 }}>
          {/* 검색 + 필터 버튼 + 입고 */}
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <div style={{ position: "relative", flex: "1 1 0", minWidth: 0 }}>
              <svg
                width="13" height="13" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)", pointerEvents: "none" }}
              >
                <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
              </svg>
              <input
                type="text"
                placeholder="제목 / 아티스트 검색"
                value={search}
                onChange={(e) => handleSearchChange(e.target.value)}
                style={{
                  backgroundColor: "var(--bg-card)",
                  border: "1px solid var(--border)",
                  color: "var(--text)",
                  borderRadius: 50,
                  padding: "8px 12px 8px 32px",
                  fontSize: 13,
                  width: "100%",
                }}
              />
            </div>
            {/* 필터 버튼 */}
            <button
              onClick={() => setSheetOpen(true)}
              style={{
                display: "flex", alignItems: "center", gap: 5,
                backgroundColor: activeFilterCount > 0 ? "rgba(232,213,163,0.12)" : "var(--bg-card)",
                border: `1px solid ${activeFilterCount > 0 ? "rgba(232,213,163,0.45)" : "var(--border)"}`,
                color: activeFilterCount > 0 ? "var(--accent)" : "var(--text-muted)",
                borderRadius: 8, padding: "8px 12px",
                fontSize: 13, fontWeight: activeFilterCount > 0 ? 700 : 400,
                cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0,
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="4" y1="6" x2="20" y2="6" /><line x1="8" y1="12" x2="16" y2="12" /><line x1="11" y1="18" x2="13" y2="18" />
              </svg>
              {activeFilterCount > 0 ? `필터 ${activeFilterCount}` : "필터"}
            </button>
            {/* 입고 */}
            <button
              data-tour="albums-import"
              onClick={() => profile ? setShowAddModal(true) : triggerBlock()}
              style={{
                backgroundColor: "var(--accent)",
                border: "none",
                color: "var(--bg)",
                borderRadius: 8,
                padding: "8px 14px",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              입고
            </button>
          </div>

          {/* 활성 필터 칩 */}
          {activeChips.length > 0 && (
            <div
              className="no-scrollbar"
              style={{ display: "flex", gap: 6, overflowX: "auto", paddingTop: 8, paddingBottom: 2 }}
            >
              {activeChips.map((chip) => (
                <span
                  key={chip.key}
                  style={{
                    display: "inline-flex", alignItems: "center", gap: 5,
                    backgroundColor: "rgba(232,213,163,0.1)",
                    border: "1px solid rgba(232,213,163,0.35)",
                    borderRadius: 20, padding: "4px 10px 4px 12px",
                    fontSize: 12, color: "var(--accent)", fontWeight: 600,
                    whiteSpace: "nowrap", flexShrink: 0,
                  }}
                >
                  {chip.label}
                  <button
                    onClick={chip.onRemove}
                    style={{
                      background: "none", border: "none", cursor: "pointer",
                      color: "var(--accent)", fontSize: 13, lineHeight: 1,
                      padding: 0, display: "flex", alignItems: "center",
                    }}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* ── 데스크탑 (hidden sm:block): 2줄 필터 바 ── */}
        <div className="hidden sm:block" style={{ paddingTop: 14, paddingBottom: 12 }}>
          {/* Row 1: 검색 + 정렬 + 입고 */}
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10 }}>
            <div style={{ position: "relative", flex: "1 1 0", minWidth: 0 }}>
              <svg
                width="13" height="13" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)", pointerEvents: "none" }}
              >
                <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
              </svg>
              <input
                type="text"
                placeholder="제목 / 아티스트 검색"
                value={search}
                onChange={(e) => handleSearchChange(e.target.value)}
                style={{
                  backgroundColor: "var(--bg-card)",
                  border: "1px solid var(--border)",
                  color: "var(--text)",
                  borderRadius: 50,
                  padding: "7px 12px 7px 32px",
                  fontSize: 13,
                  width: "100%",
                }}
              />
            </div>
            <FilterSelect
              value={sort}
              onChange={handleSortChange}
              options={sortOptions}
              title="정렬 기준"
              feature="음반고_정렬"
              active={sort !== "newest"}
              style={{ borderRadius: 8, padding: "7px 10px", flexShrink: 0 }}
            />
            <button
              data-tour="albums-import"
              onClick={() => profile ? setShowAddModal(true) : triggerBlock()}
              style={{
                backgroundColor: "var(--accent)",
                border: "none",
                color: "var(--bg)",
                borderRadius: 8,
                padding: "7px 14px",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              입고
            </button>
          </div>

          {/* Row 2: 장르 + 지역 + 미청음 + 내평점 */}
          <div className="flex items-center gap-x-2" style={{ marginBottom: 8 }}>
            <div
              className="no-scrollbar"
              style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2, flex: "1 1 0", minWidth: 0 }}
            >
              {(["", ...genres] as string[]).map((g) => {
                const isSelected = g === genre;
                return (
                  <button
                    key={g}
                    onClick={() => handleGenreChange(g)}
                    style={{
                      flexShrink: 0,
                      backgroundColor: isSelected ? "var(--accent)" : "var(--bg-card)",
                      border: `1px solid ${isSelected ? "var(--accent)" : "var(--border)"}`,
                      color: isSelected ? "var(--bg)" : "var(--text-sub)",
                      borderRadius: 20, padding: "4px 12px",
                      fontSize: 12, fontWeight: isSelected ? 700 : 400,
                      cursor: "pointer", whiteSpace: "nowrap",
                      transition: "background-color 0.12s, border-color 0.12s, color 0.12s",
                    }}
                  >
                    {g === "" ? "전체" : g}
                  </button>
                );
              })}
            </div>
            <div className="flex-shrink-0" style={{ width: 1, height: 18, backgroundColor: "var(--border)" }} />
            <div data-tour="albums-score-filter" style={{ display: "flex", gap: 5, flexShrink: 0, alignItems: "center" }}>
              {(["국내", "해외"] as const).map((r) => (
                <button
                  key={r}
                  onClick={() => handleRegionChange(r)}
                  style={{
                    backgroundColor: region === r ? "rgba(232,213,163,0.12)" : "transparent",
                    border: `1px solid ${region === r ? "rgba(232,213,163,0.45)" : "var(--border)"}`,
                    color: region === r ? "var(--accent)" : "var(--text-muted)",
                    borderRadius: 6, padding: "4px 9px", fontSize: 11,
                    cursor: "pointer", fontWeight: region === r ? 700 : 400,
                    whiteSpace: "nowrap", transition: "background-color 0.12s, border-color 0.12s, color 0.12s",
                  }}
                >{r}</button>
              ))}
              {profile && (
                <button
                  onClick={handleUnratedToggle}
                  style={{
                    backgroundColor: unrated ? "rgba(232,213,163,0.12)" : "transparent",
                    border: `1px solid ${unrated ? "rgba(232,213,163,0.45)" : "var(--border)"}`,
                    color: unrated ? "var(--accent)" : "var(--text-muted)",
                    borderRadius: 6, padding: "4px 9px", fontSize: 11,
                    cursor: "pointer", fontWeight: unrated ? 700 : 400,
                    whiteSpace: "nowrap", transition: "background-color 0.12s, border-color 0.12s, color 0.12s",
                  }}
                >미청음만</button>
              )}
              {profile && (
                <FilterSelect
                  value={myScore ?? ""}
                  onChange={(v) => {
                    applyScoreFilter(v ? Number(v) : null);
                  }}
                  options={[
                    { value: "", label: "내 평점" },
                    ...[1,2,3,4,5,6,7,8].map((s) => ({ value: s, label: `${s}점` })),
                  ]}
                  title="내 평점"
                  feature="음반고_내평점필터"
                  active={myScore !== null}
                  style={{ fontSize: 11, padding: "4px 8px" }}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* scoreUserId 일회용 필터 배지 (데스크탑 전용 — 모바일은 활성 칩으로 처리) */}
      {scoreUserId && myScore !== null && (() => {
        const scoreUser = getUserById(scoreUserId);
        return (
          <div className="hidden sm:flex" style={{ alignItems: "center", gap: 8, marginBottom: 16 }}>
            <span style={{
              display: "inline-flex", alignItems: "center", gap: 6,
              backgroundColor: "rgba(var(--accent-rgb), 0.1)",
              border: "1px solid rgba(var(--accent-rgb), 0.35)",
              borderRadius: 20, padding: "4px 12px",
              fontSize: 12, color: "var(--accent)", fontWeight: 600,
            }}>
              {scoreUser?.display_name ?? scoreUserId}님의 {myScore}점 앨범
              <button
                onClick={clearScoreFilter}
                style={{ background: "none", border: "none", cursor: "pointer", color: "var(--accent)", fontSize: 14, lineHeight: 1, padding: 0, display: "flex", alignItems: "center" }}
              >
                ✕
              </button>
            </span>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>— 일회용 필터</span>
          </div>
        );
      })()}

      {/* 앨범 그리드 */}
      {filterLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {Array.from({ length: Math.min(Math.max(albums.length, 6), 20) }).map((_, i) => (
            <div key={i} className="skeleton-shimmer rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
              <div style={{ aspectRatio: "1/1" }} />
              <div style={{ padding: "12px 14px" }}>
                <div style={{ height: 13, width: "70%", borderRadius: 4, backgroundColor: "var(--bg-elevated)", marginBottom: 6 }} />
                <div style={{ height: 11, width: "45%", borderRadius: 4, backgroundColor: "var(--bg-elevated)" }} />
              </div>
            </div>
          ))}
        </div>
      ) : loading && albums.length === 0 ? (
        <div style={{ display: "flex", justifyContent: "center", padding: "80px 0" }}>
          <Spinner size={22} />
        </div>
      ) : fetchError ? (
        <div className="text-center py-10 sm:py-20 flex flex-col items-center gap-3">
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>불러오지 못했어요</p>
          <button
            onClick={() => handleFilter(filters)}
            style={{
              backgroundColor: "var(--bg-card)", border: "1px solid var(--border)", color: "var(--text-sub)",
              borderRadius: 6, padding: "7px 16px", fontSize: 13, cursor: "pointer",
            }}
          >
            다시 시도
          </button>
        </div>
      ) : albums.length === 0 ? (
        <div className="text-center py-10 sm:py-20 flex flex-col items-center gap-3">
          <p style={{ fontSize: 28, marginBottom: 2 }}>♪</p>
          <p style={{ color: "var(--text)", fontSize: 14, fontWeight: 600 }}>
            {search ? `"${search}" 검색 결과가 없어요` : "아직 음반이 없어요"}
          </p>
          <p style={{ color: "var(--text-muted)", fontSize: 12, lineHeight: 1.6, marginBottom: 4 }}>
            {search ? "다른 검색어로 찾거나 직접 추가해보세요" : "필터를 바꾸거나 음반을 추가해보세요"}
          </p>
          {search && profile && (
            <button
              onClick={() => setShowAddModal(true)}
              style={{
                backgroundColor: "var(--accent)", border: "none", color: "var(--bg)",
                borderRadius: 6, padding: "7px 16px", fontSize: 13, fontWeight: 600,
                cursor: "pointer",
              }}
            >
              &ldquo;{search}&rdquo; 바로 추가하기
            </button>
          )}
          {search && (
            <Link
              href="/board"
              style={{ color: "var(--text-muted)", fontSize: 12 }}
            >
              게시판에서 입고 요청하기 →
            </Link>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {albums.map((album, i) => (
            <div
              key={album.id}
              className={albums.length <= 10 ? "animate-stagger" : ""}
              style={albums.length <= 10 ? { animationDelay: `${i * 0.045}s` } : undefined}
            >
              <AlbumCard album={album} onNavigate={() => {
                setNavigatingAlbumId(album.id);
                // 안전장치: 이동이 실패해 주소가 안 바뀌면 4초 뒤 해제 (정상이면 주소 변경 후 220ms에 먼저 해제됨)
                if (navigatingClearRef.current) clearTimeout(navigatingClearRef.current);
                navigatingClearRef.current = setTimeout(() => setNavigatingAlbumId(null), 4000);
                fetchControllerRef.current?.abort();
                if (debounceRef.current) clearTimeout(debounceRef.current);
                if (search) trackSearch(search, albums.length);
              }} />
            </div>
          ))}
        </div>
      )}

      {/* 무한 스크롤 sentinel */}
      <div ref={sentinelRef} style={{ height: 1 }} />
      {loading && albums.length > 0 && (
        <div style={{ display: "flex", justifyContent: "center", padding: "20px 0" }}>
          <Spinner size={16} />
        </div>
      )}
      {loadMoreError && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, padding: "16px 0" }}>
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>더 불러오지 못했어요</p>
          <button
            onClick={() => handleLoadMore()}
            style={{ fontSize: 12, color: "var(--accent)", background: "none", border: "1px solid var(--border)", borderRadius: 6, padding: "5px 14px", cursor: "pointer", fontFamily: "inherit" }}
          >
            다시 시도
          </button>
        </div>
      )}
      {!hasMore && albums.length > 0 && !loading && !loadMoreError && (
        <p style={{ textAlign: "center", color: "var(--text-muted)", fontSize: 12, padding: "16px 0", opacity: 0.5 }}>
          전부 불러왔어요
        </p>
      )}

      <AlbumFilterSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        genre={genre}
        region={region}
        sort={sort}
        unrated={unrated}
        myScore={myScore}
        genres={genres}
        hasProfile={!!profile}
        onGenreChange={handleGenreChange}
        onRegionChange={handleRegionChange}
        onSortChange={handleSortChange}
        onUnratedToggle={handleUnratedToggle}
        onScoreFilter={handleScoreFilter}
        onReset={handleReset}
      />

      {showAddModal && (
        <AlbumAddModal
          onClose={() => setShowAddModal(false)}
          onAdded={() => { albumAddedRef.current = true; }}
          initialSearch={albums.length === 0 && search ? search : undefined}
        />
      )}

      {/* 앨범 클릭 즉시 노출되는 모달 로딩 스켈레톤 (loading.tsx와 동일, z-99로 실제 모달 뒤에 깔림) */}
      {navigatingAlbumId && (
        <div
          style={{
            position: "fixed", inset: 0, zIndex: 99,
            backgroundColor: "rgba(0,0,0,0.55)",
            display: "flex", alignItems: "flex-end", justifyContent: "center",
          }}
        >
          <div
            style={{
              backgroundColor: "var(--bg-card)",
              width: "100%", maxWidth: 520,
              overflow: "hidden", display: "flex", flexDirection: "column",
            }}
            className="rounded-t-2xl sm:rounded-2xl sm:mb-10 sm:max-h-[85dvh]"
          >
            <div className="sm:hidden" style={{ display: "flex", justifyContent: "center", padding: "10px 0 6px" }}>
              <div style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: "var(--border-light)" }} />
            </div>
            <div className="skeleton-shimmer" style={{ width: "100%", aspectRatio: "16/7", flexShrink: 0 }} />
            <div style={{ padding: "20px 20px 0", display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="skeleton-shimmer" style={{ height: 22, width: "55%", borderRadius: 6 }} />
              <div className="skeleton-shimmer" style={{ height: 14, width: "38%", borderRadius: 6 }} />
              <div className="skeleton-shimmer" style={{ height: 14, width: "28%", borderRadius: 6, marginTop: 4 }} />
              <div className="skeleton-shimmer" style={{ height: 80, width: "100%", borderRadius: 8, marginTop: 8 }} />
            </div>
            <div style={{ height: 24 }} />
          </div>
        </div>
      )}
    </>
  );
}
