"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { leaveOverlaysThen } from "@/lib/overlayStack";

/**
 * 모달·시트 안에서 다른 페이지로 가는 링크 — 열린 레이어가 쌓은 히스토리 항목을 먼저 정리하고 이동한다
 * (이동한 페이지에서 뒤로가기 한 번이면 원래 페이지). 사용법은 next/link와 같고 href는 문자열만.
 * Ctrl·Cmd·Shift+클릭(새 탭·새 창)은 브라우저 기본 동작 그대로.
 */
export default function OverlayLink({ href, onClick, ...rest }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const router = useRouter();
  return (
    <Link
      href={href}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        leaveOverlaysThen(() => router.push(href));
      }}
    />
  );
}
