"use client";

import { useEffect, useRef } from "react";

/**
 * 입력 보호 확인창 — 입고·SoundCloud 입고·앨범 수정 공용.
 * 열고 닫는 흐름(ESC·뒤로가기 포함)은 lib/overlayStack.ts `useGuardedOverlayLayer`가 맡고, 이건 화면만 그린다.
 * 모달이 길어 확인창이 화면 밖일 수 있으므로 뜰 때 보이는 위치로 스크롤한다.
 */
export default function CloseConfirmBox({
  onConfirm,
  onCancel,
  message = "입력한 내용이 저장되지 않아요. 닫을까요?",
}: {
  /** 확인 없이 닫기 */
  onConfirm: () => void;
  /** 확인창만 닫고 계속 입력 */
  onCancel: () => void;
  message?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  return (
    <div ref={ref} style={{
      padding: "12px 14px", borderRadius: 8,
      backgroundColor: "rgba(var(--accent-rgb), 0.06)",
      border: "1px solid rgba(var(--accent-rgb), 0.25)",
      animation: "fadeUp 0.15s ease-out",
    }}>
      <p style={{ fontSize: 12.5, color: "var(--text)", lineHeight: 1.6, marginBottom: 10 }}>{message}</p>
      <div style={{ display: "flex", gap: 8 }}>
        <button
          onClick={onConfirm}
          style={{ fontSize: 12, fontWeight: 700, color: "var(--error)", background: "none", border: "1px solid var(--error)", borderRadius: 6, padding: "6px 14px", cursor: "pointer" }}
        >
          닫기
        </button>
        <button
          onClick={onCancel}
          style={{ fontSize: 12, color: "var(--text-muted)", background: "none", border: "1px solid var(--border)", borderRadius: 6, padding: "6px 12px", cursor: "pointer" }}
        >
          계속 입력
        </button>
      </div>
    </div>
  );
}
