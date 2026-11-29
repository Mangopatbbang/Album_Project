"use client";

/**
 * 로그인 후 원래 화면으로 돌아가기 — 로그인 페이지로 보낼 때 현재 위치를 ?next=로 넘기고,
 * 로그인 성공 시 그 위치로 복귀한다.
 *
 * 보안: next는 우리 사이트 안의 경로("/"로 시작, "//"·"/\" 아님)만 허용 — 외부 사이트로 보내는 피싱(open redirect) 차단.
 * 인증 페이지(/login·/signup·/auth)는 돌아갈 곳으로 쓰지 않는다 (루프 방지).
 */

const AUTH_PREFIXES = ["/login", "/signup", "/auth"];

/** 돌아갈 경로를 검증해 반환. 쓸 수 없으면 "/" */
export function safeNext(raw: string | null | undefined): string {
  if (!raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  if (AUTH_PREFIXES.some((p) => raw === p || raw.startsWith(p + "/") || raw.startsWith(p + "?"))) return "/";
  return raw;
}

/** 현재 화면으로 돌아오는 로그인 페이지 주소 (클라이언트에서만 호출) */
export function loginUrl(): string {
  const here = window.location.pathname + window.location.search;
  const next = safeNext(here);
  return next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}

/** 로그인 페이지에서: 주소창의 ?next= 값을 검증해 반환 */
export function nextFromLocation(): string {
  return safeNext(new URLSearchParams(window.location.search).get("next"));
}
