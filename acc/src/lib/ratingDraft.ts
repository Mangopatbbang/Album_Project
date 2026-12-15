"use client";

/**
 * 앨범 모달 작성 중 내용 임시저장 (점수·한줄평·비공개 메모).
 *
 * 왜: 음반고 카드로 연 앨범 모달(주소형)은 뒤로가기를 누르는 순간 Next가 이미 주소를 바꿔
 * 확인창으로 막을 수 없다 → 작성 중이던 내용을 잃지 않게 저장해 두고, 다시 열면 복원한다.
 * (docs/refactor/overlay-stack.md "남은 결정" — 2026-12-15 임시저장으로 결정)
 *
 * - 이 탭에서만 유지(sessionStorage) — 탭을 닫으면 사라짐. 24시간 지나면 버림
 * - 저장·명시적 닫기("닫기" 확인)·평가 삭제·되돌리기 때 지움
 */

const PREFIX = "acs_rating_draft:";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type RatingDraft = { score: number | null; review: string; note: string };

const key = (userId: string, albumId: string) => `${PREFIX}${userId}:${albumId}`;

export function saveRatingDraft(userId: string, albumId: string, draft: RatingDraft) {
  try {
    sessionStorage.setItem(key(userId, albumId), JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch { /* 저장 공간 부족·비공개 모드 — 임시저장은 보조 기능이라 무시 */ }
}

export function readRatingDraft(userId: string, albumId: string): RatingDraft | null {
  try {
    const raw = sessionStorage.getItem(key(userId, albumId));
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<RatingDraft & { savedAt: number }>;
    const valid =
      (d.score === null || (typeof d.score === "number" && d.score >= 1 && d.score <= 8)) &&
      typeof d.review === "string" && typeof d.note === "string" && typeof d.savedAt === "number";
    if (!valid || Date.now() - (d.savedAt as number) > MAX_AGE_MS) {
      sessionStorage.removeItem(key(userId, albumId));
      return null;
    }
    return { score: d.score as number | null, review: d.review as string, note: d.note as string };
  } catch {
    return null;
  }
}

export function clearRatingDraft(userId: string, albumId: string) {
  try { sessionStorage.removeItem(key(userId, albumId)); } catch { /* 무시 */ }
}
