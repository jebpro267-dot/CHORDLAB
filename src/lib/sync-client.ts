/**
 * Client for ChordLab's self-hosted SQLite sync (`/api/sync/*`) and
 * revocable read-only share links (`/api/share/*`).
 */

import { backendFetch, backendJson, getBackendBaseUrl } from "./backend";
import { applyBackupPayload, buildBackupPayload, type BackupPayload } from "./backup-zip";
import type { Song } from "./storage";

const SYNC_REV_KEY = "chordlab.sync.revision.v1";

export interface SyncStateResponse {
  ok: boolean;
  revision: number;
  updatedAt: number | null;
  payload: Partial<BackupPayload> | null;
}

export interface SyncConflictError extends Error {
  status: 409;
  serverRevision: number;
}

export function getLocalSyncRevision(): number {
  if (typeof window === "undefined") return 0;
  const raw = localStorage.getItem(SYNC_REV_KEY);
  const n = raw ? parseInt(raw, 10) : 0;
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function setLocalSyncRevision(rev: number): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(SYNC_REV_KEY, String(Math.max(0, Math.floor(rev))));
}

export async function pullCloudSync(): Promise<{
  revision: number;
  updatedAt: number | null;
  applied: {
    songsRestored: number;
    setlistsRestored: number;
    cardsRestored: number;
    logsRestored: number;
  };
}> {
  const res = await backendJson<SyncStateResponse>("/api/sync/state", { method: "GET" });
  const applied = res.payload
    ? applyBackupPayload(res.payload)
    : { songsRestored: 0, setlistsRestored: 0, cardsRestored: 0, logsRestored: 0 };
  setLocalSyncRevision(res.revision);
  return { revision: res.revision, updatedAt: res.updatedAt, applied };
}

export async function pushCloudSync(forceBaseRevision?: number): Promise<{
  revision: number;
  updatedAt: number;
}> {
  const baseRevision = forceBaseRevision ?? getLocalSyncRevision();
  const payload = buildBackupPayload();
  const response = await backendFetch("/api/sync/state", {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "If-Match": `"rev-${baseRevision}"`,
    },
    body: JSON.stringify({ baseRevision, payload }),
  });

  if (response.status === 409) {
    const body = (await response.json().catch(() => ({}))) as {
      detail?: string;
      serverRevision?: number;
    };
    const err = new Error(
      body.detail ?? "Cloud state changed on another device. Pull latest before pushing.",
    ) as SyncConflictError;
    err.status = 409;
    err.serverRevision = typeof body.serverRevision === "number" ? body.serverRevision : baseRevision;
    throw err;
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail ?? `Cloud sync failed (HTTP ${response.status}).`);
  }

  const saved = (await response.json()) as { revision: number; updatedAt: number };
  setLocalSyncRevision(saved.revision);
  return saved;
}

export interface ShareCreateResponse {
  ok: boolean;
  shareId: string;
  token: string;
  songId: string;
  title: string;
  createdAt: number;
  expiresAt: number;
  path: string;
}

export interface ShareSummary {
  shareId: string;
  songId: string;
  title: string;
  createdAt: number;
  expiresAt: number;
  revoked: boolean;
}

export interface SharedSongResponse {
  ok: boolean;
  shareId: string;
  songId: string;
  title: string;
  createdAt: number;
  expiresAt: number;
  song: Song;
}

export async function createShareLink(song: Song, expiresInDays = 30): Promise<ShareCreateResponse> {
  return backendJson<ShareCreateResponse>("/api/share", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ songId: song.id, song, expiresInDays }),
  });
}

export async function listMyShareLinks(): Promise<ShareSummary[]> {
  const res = await backendJson<{ ok: boolean; shares: ShareSummary[] }>("/api/share/mine", {
    method: "GET",
  });
  return res.shares ?? [];
}

export async function revokeShareLink(tokenOrShareId: string): Promise<void> {
  await backendJson<{ ok: boolean; revoked: boolean }>(
    `/api/share/${encodeURIComponent(tokenOrShareId)}`,
    { method: "DELETE" },
  );
}

export async function fetchSharedSong(token: string): Promise<SharedSongResponse> {
  const res = await fetch(`${getBackendBaseUrl()}/api/share/${encodeURIComponent(token)}`, {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail ?? `Shared sheet unavailable (HTTP ${res.status}).`);
  }
  return (await res.json()) as SharedSongResponse;
}
