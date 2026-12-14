"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter, usePathname } from "next/navigation";
import AlbumModal from "@/components/album/AlbumModal";
import type { AlbumWithRatings } from "@/types";

type ModalState = { albumId: string; album: AlbumWithRatings };

export default function GlobalAlbumModalOverlay() {
  const router = useRouter();
  const pathname = usePathname();
  const [modal, setModal] = useState<ModalState | null>(null);

  // AlbumCard가 router.push를 호출한 직후, pathname이 아직 /album/에 안착하기 전의
  // 짧은 윈도우 동안 navigation-away 감지 로직이 모달을 닫는 race condition을 방지
  const openingRef = useRef(false);
  const openingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 주소가 /album/ 에 도착하기 전에 닫힘 — 도착하면 그때 되돌린다 (지금 back하면 음반고 이전 페이지로 감)
  const closeAfterLandRef = useRef(false);

  // open-album-modal 이벤트 → 즉시 모달 표시
  useEffect(() => {
    const handler = (e: Event) => {
      const { id, album } = (e as CustomEvent<{ id: string; album: AlbumWithRatings }>).detail;
      openingRef.current = true;
      closeAfterLandRef.current = false; // 새로 여는 중 — 이전에 미뤄둔 되돌리기는 무효
      if (openingTimerRef.current) clearTimeout(openingTimerRef.current);
      // RSC 응답이 늦어도 5초 후엔 가드 강제 해제 (최후 안전망) — 미뤄둔 되돌리기도 함께 폐기
      openingTimerRef.current = setTimeout(() => { openingRef.current = false; closeAfterLandRef.current = false; }, 5000);
      setModal({ albumId: id, album });
    };
    window.addEventListener("open-album-modal", handler);
    return () => {
      window.removeEventListener("open-album-modal", handler);
      if (openingTimerRef.current) clearTimeout(openingTimerRef.current);
    };
  }, []);

  // pathname 변화 처리: /album/ 착지 시 opening 가드 해제, 이탈 시 모달 닫기
  useEffect(() => {
    if (pathname.startsWith("/album/")) {
      // RSC 착지 확인 → opening 가드 즉시 해제
      openingRef.current = false;
      if (openingTimerRef.current) { clearTimeout(openingTimerRef.current); openingTimerRef.current = null; }
      // 도착 전에 이미 닫혔으면 이제 되돌림 (음반고로)
      if (closeAfterLandRef.current) { closeAfterLandRef.current = false; router.back(); }
    } else if (modal && !openingRef.current) {
      // /album/ 외부로 이동했고 opening 중이 아닐 때만 닫기
      setModal(null);
    }
  }, [pathname, modal, router]);

  // 명시적 닫기 (버튼/백드롭/스와이프): pathname 상태 무관, 즉시 닫기
  const handleClose = useCallback(() => {
    setModal(null);
    // 주소 이동이 아직 안 끝났으면(카드 누르자마자 ✕) 지금 back하면 음반고 이전 페이지로 감 → 도착 후 되돌림
    if (openingRef.current && !window.location.pathname.startsWith("/album/")) {
      closeAfterLandRef.current = true;
      return;
    }
    router.back();
  }, [router]);

  const handleSaved = useCallback(async (albumId: string, updatedAlbum?: AlbumWithRatings) => {
    if (updatedAlbum) {
      window.dispatchEvent(new CustomEvent("album-updated", { detail: { albumId, data: updatedAlbum } }));
      return;
    }
    const res = await fetch(`/api/albums/${albumId}?_=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) {
      window.dispatchEvent(new CustomEvent("album-deleted", { detail: { albumId } }));
      return;
    }
    const updated: AlbumWithRatings = await res.json();
    window.dispatchEvent(new CustomEvent("album-updated", { detail: { albumId, data: updated } }));
  }, []);

  if (!modal) return null;

  return (
    <AlbumModal
      album={modal.album}
      onClose={handleClose}
      source="albums_grid"
      routerManaged
      onSaved={handleSaved}
      zIndex={200}
    />
  );
}
