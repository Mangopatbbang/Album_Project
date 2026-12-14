"use client";

/**
 * 오버레이 스택 — 모달·시트·팝업의 ESC·뒤로가기를 "맨 위 레이어 하나"에만 전달한다.
 * 설계: docs/refactor/overlay-stack.md
 *
 * - ESC: 맨 위 레이어 하나에만 닫기 요청. 한글 조합 중(isComposing)이거나 이미 처리된(defaultPrevented) 입력은 무시.
 * - 뒤로가기: 히스토리 항목마다 레이어 번호(__overlay)를 붙인다. 뒤로가기 후 현재 항목 번호보다 위에 있던
 *   "열린" 히스토리 레이어 중 맨 위 하나에만 닫기 요청.
 *   → 레이어가 닫힌 뒤 코드가 정리용으로 실행하는 back()은 이미 스택에 없는 레이어의 항목만 지우므로 자연히 무시된다.
 *     (실행 횟수를 세는 방식은 브라우저가 back()을 취소하면 다음 사용자 뒤로가기를 삼키므로 쓰지 않음)
 * - 닫기 거절(false): 입력 중 확인창 등. 뒤로가기는 이미 한 칸 돌아갔으므로 항목을 다시 넣는다.
 *   단 짧은 시간 안에 반복되면 다시 넣지 않는다 (무한루프 최후 차단).
 * - 교체: 레이어가 닫히는 같은 순간에 다른 레이어가 열리면 back()+push 대신 현재 항목을 재사용한다 (경합 방지).
 * - 정리: 레이어가 닫히면 "맨 위의 남은 항목들"(닫힌 레이어들이 남긴 항목)을 한 번에 지운다 —
 *   여러 레이어가 동시에 닫혀도(예: SoundCloud 입고 저장 → 입고 모달까지 닫힘) 항목이 남지 않게.
 *
 * 각 레이어의 닫기 동작(애니메이션·확인창·닫힌 뒤 처리)은 레이어 자신이 그대로 수행한다. 스택은 "누구에게 전달할지"만 정한다.
 */

import { useEffect, useRef } from "react";

/** history: 뒤로가기로 닫힘(히스토리 항목 1개) · escOnly: ESC로만 닫힘(뒤로가기는 기존대로 페이지 이동) */
export type OverlayKind = "history" | "escOnly";
export type CloseReason = "escape" | "back";
/** false를 반환하면 닫기 거절 (예: 입력 중 확인창을 띄움) */
export type RequestClose = (reason: CloseReason) => boolean | void;

type Layer = {
  id: number;
  kind: OverlayKind;
  requestClose: RequestClose;
  /** 닫기 요청을 수락해 닫히는 중 (애니메이션) — 이후 입력은 이 레이어에 전달하지 않음 */
  closing: boolean;
  lastRepushAt: number;
};

const STATE_KEY = "__overlay";
// 코드가 일으키는 루프는 수 ms 간격으로 반복됨. 사람의 빠른 연속 뒤로가기(수백 ms)는 막지 않도록 짧게.
const REPUSH_GUARD_MS = 100;

const stack: Layer[] = [];
let seq = 0;
let listenersInstalled = false;
/** 지금 브라우저 히스토리에 남아 있다고 보는 레이어 항목 번호들 (쌓인 순서 = 오름차순) */
let liveEntries: number[] = [];
/** 항목 정리가 이번 틱 끝(microtask)에 예약됨 — 같은 순간 열린 레이어가 있으면 항목을 재사용 */
let cleanupScheduled = false;
/** leaveOverlaysThen이 항목을 정리하는 중 — 이 동안의 popstate는 닫기 요청이 아님 */
let leaving = false;

function currentEntryId(): number {
  const v = (window.history.state as Record<string, unknown> | null)?.[STATE_KEY];
  return typeof v === "number" ? v : 0;
}

function pushEntry(id: number) {
  // Next.js(16)는 history.pushState를 감싸 라우터 상태(__NA 등)를 자동 복사한다 → 같은 페이지로 인식되어 안전.
  window.history.pushState({ [STATE_KEY]: id }, "");
  liveEntries.push(id);
}

/** 열린 히스토리 레이어 중 맨 위 번호 (없으면 0) */
function topOpenHistoryId(): number {
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === "history") return stack[i].id;
  return 0;
}

/** 현재 항목이 닫힌 레이어의 것인지 (열린 레이어 것이 아니고, 우리가 만든 항목) */
function isStaleCurrentEntry(cur: number): boolean {
  return cur > 0 && liveEntries.includes(cur) && !stack.some((l) => l.kind === "history" && l.id === cur);
}

function scheduleCleanup() {
  if (cleanupScheduled) return;
  cleanupScheduled = true;
  queueMicrotask(() => {
    cleanupScheduled = false;
    const cur = currentEntryId();
    if (!isStaleCurrentEntry(cur)) return; // 이미 뒤로가기로 빠졌거나 페이지 이동 후 — 건드리지 않음 (기존 동작과 동일)
    const top = topOpenHistoryId();
    // 현재 항목부터 아래로, 열린 맨 위 레이어 항목 바로 위까지가 닫힌 레이어들이 남긴 항목
    const stale = liveEntries.filter((id) => id > top && id <= cur);
    liveEntries = liveEntries.filter((id) => !(id > top && id <= cur));
    // 이 항목들의 레이어는 이미 스택에 없으므로 onPopState가 닫기 요청으로 착각하지 않음
    window.history.go(-stale.length);
  });
}

function request(layer: Layer, reason: CloseReason): boolean {
  if (layer.requestClose(reason) === false) return false;
  layer.closing = true;
  return true;
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
  const top = stack[stack.length - 1];
  if (!top || top.closing) return;
  request(top, "escape");
}

function onPopState() {
  const cur = currentEntryId();
  // 현재 항목보다 위의 항목은 앞으로가기 쪽으로 밀려남 — 다음 push 때 브라우저가 버림
  liveEntries = liveEntries.filter((id) => id <= cur);
  if (leaving) return; // 다른 페이지로 이동하기 전 항목 정리 중 — 레이어는 이동으로 사라짐
  for (let i = stack.length - 1; i >= 0; i--) {
    const layer = stack[i];
    if (layer.kind !== "history") continue;
    // 맨 위 히스토리 레이어의 항목이 아직 현재 항목 이하 → 이번 뒤로가기는 그 위의 다른 항목(정리용 back 등) — 무시
    if (layer.id <= cur) return;
    if (layer.closing) return; // 이미 닫히는 중 — 사용자의 뒤로가기가 그 항목을 소모한 것으로 충분
    if (!request(layer, "back")) {
      const now = Date.now();
      if (now - layer.lastRepushAt > REPUSH_GUARD_MS) {
        layer.lastRepushAt = now;
        pushEntry(layer.id);
      }
    }
    return; // 뒤로가기 한 번 = 레이어 하나
  }
}

function ensureListeners() {
  if (listenersInstalled) return;
  listenersInstalled = true;
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("popstate", onPopState);
}

export function registerOverlay(kind: OverlayKind, requestClose: RequestClose): number {
  ensureListeners();
  const id = ++seq;
  stack.push({ id, kind, requestClose, closing: false, lastRepushAt: 0 });
  if (kind === "history") {
    const cur = currentEntryId();
    if (cleanupScheduled && isStaleCurrentEntry(cur)) {
      // 교체: 방금 닫힌 레이어의 항목을 그대로 재사용 (back + push 경합 방지)
      window.history.replaceState({ ...(window.history.state ?? {}), [STATE_KEY]: id }, "");
      liveEntries = liveEntries.map((x) => (x === cur ? id : x));
    } else {
      pushEntry(id);
    }
  }
  return id;
}

export function unregisterOverlay(id: number) {
  const idx = stack.findIndex((l) => l.id === id);
  if (idx < 0) return;
  const [layer] = stack.splice(idx, 1);
  if (layer.kind !== "history") return;
  scheduleCleanup();
}

/**
 * 레이어 안에서 다른 페이지로 이동할 때: 열린 레이어들이 쌓은 히스토리 항목을 먼저 지운 뒤 이동한다.
 * → 이동한 페이지에서 뒤로가기 한 번이면 원래 페이지 (남은 항목 때문에 뒤로가기가 헛돌지 않음).
 * 설계: docs/refactor/overlay-stack.md "모달 안에서 다른 페이지로 이동"
 */
export function leaveOverlaysThen(navigate: () => void) {
  const cur = currentEntryId();
  const ours = liveEntries.filter((id) => id <= cur);
  if (leaving || cur === 0 || ours.length === 0) { navigate(); return; }
  leaving = true;
  liveEntries = liveEntries.filter((id) => id > cur);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.removeEventListener("popstate", finish);
    clearTimeout(fallback);
    leaving = false;
    navigate();
  };
  window.addEventListener("popstate", finish);
  const fallback = setTimeout(finish, 500); // popstate가 안 오면(브라우저 차이) 그대로 이동
  window.history.go(-ours.length);
}

/**
 * 이 히스토리 상태가 레이어가 쌓은 항목인지 (예: 음반고 필터가 모달·시트 위에서는 주소 쓰기를 미룰 때).
 * 모든 오버레이가 스택을 쓰므로 판단 기준은 이 모듈의 키 하나뿐.
 */
export function isOverlayHistoryState(state: unknown): boolean {
  return typeof (state as Record<string, unknown> | null)?.[STATE_KEY] === "number";
}

/** 열린 오버레이가 하나라도 있는지 (예: 스와이프 탭 이동을 모달 위에서 막을 때) */
export function hasOpenOverlay(): boolean {
  return stack.length > 0;
}

/**
 * 오버레이를 스택에 등록한다. open인 동안 ESC·뒤로가기가 이 레이어에 올 때(맨 위일 때)만 onRequestClose가 호출된다.
 * ✕·배경 클릭 등 레이어 자체 UI로 닫을 때는 기존처럼 직접 닫으면 되고, 닫혀서 open이 false가 되면 히스토리는 자동 정리된다.
 */
export function useOverlayLayer(open: boolean, onRequestClose: RequestClose, kind: OverlayKind = "history") {
  const ref = useRef(onRequestClose);
  useEffect(() => {
    ref.current = onRequestClose;
  });
  useEffect(() => {
    if (!open) return;
    const id = registerOverlay(kind, (reason) => ref.current(reason));
    return () => unregisterOverlay(id);
  }, [open, kind]);
}

/**
 * 입력 보호가 있는 레이어 (설계 결정 1 — docs/refactor/overlay-stack.md "입력 보호 적용 범위").
 * - ✕·배경·취소 버튼(반환된 함수)·ESC·뒤로가기 → 잃을 입력이 있으면 확인창, 없으면 close
 * - 확인창이 떠 있을 때 ESC → 확인창만 닫힘 (확인창은 히스토리 항목 없는 escOnly 레이어)
 * - 확인창이 떠 있을 때 뒤로가기 → 확인창 취소 (모달 유지, 항목은 스택이 다시 넣음)
 * 확인창 UI와 "닫기" 버튼은 각 모달이 그린다 (모달마다 문구·위치가 다름).
 *
 * @returns attemptClose — UI에서 닫으려 할 때 호출. 실제로 닫았으면 true
 */
export function useGuardedOverlayLayer(
  open: boolean,
  opts: {
    /** 잃으면 아까운 입력이 있는지 (호출 시점 값) */
    isDirty: () => boolean;
    /** 확인 없이 실제로 닫기 (애니메이션 포함) */
    close: () => void;
    confirmOpen: boolean;
    setConfirmOpen: (open: boolean) => void;
    kind?: OverlayKind;
  },
): () => boolean {
  const { isDirty, close, confirmOpen, setConfirmOpen, kind = "history" } = opts;
  const attemptClose = (): boolean => {
    if (isDirty()) { setConfirmOpen(true); return false; }
    close();
    return true;
  };
  useOverlayLayer(open, (reason) => {
    if (reason === "back" && confirmOpen) { setConfirmOpen(false); return false; }
    return attemptClose();
  }, kind);
  useOverlayLayer(open && confirmOpen, () => { setConfirmOpen(false); }, "escOnly");
  return attemptClose;
}
