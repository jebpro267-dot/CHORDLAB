import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backendFetch,
  getBackendBaseUrl,
  setBackendBaseUrl,
  validateBackendUrl,
} from "../backend";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("validateBackendUrl", () => {
  it("allows blank string for same-origin mode", () => {
    expect(validateBackendUrl("", true)).toEqual({ ok: true, url: "" });
    expect(validateBackendUrl("   ", false)).toEqual({ ok: true, url: "" });
  });

  it("strips trailing slashes on valid HTTPS URLs", () => {
    expect(validateBackendUrl("https://api.chordlab.example///", true)).toEqual({
      ok: true,
      url: "https://api.chordlab.example",
    });
  });

  it("rejects remote HTTP URLs when HTTPS is required", () => {
    const res = validateBackendUrl("http://api.chordlab.example", true);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/HTTPS/i);
  });

  it("permits loopback HTTP URLs even when HTTPS is required", () => {
    expect(validateBackendUrl("http://localhost:8000/", true)).toEqual({
      ok: true,
      url: "http://localhost:8000",
    });
    expect(validateBackendUrl("http://127.0.0.1:8000", true)).toEqual({
      ok: true,
      url: "http://127.0.0.1:8000",
    });
  });

  it("rejects embedded credentials and unsupported schemes", () => {
    expect(validateBackendUrl("https://user:pass@api.example.com", true).ok).toBe(false);
    expect(validateBackendUrl("javascript:alert(1)", false).ok).toBe(false);
    expect(validateBackendUrl("ftp://files.example.com", false).ok).toBe(false);
  });
});

describe("backend storage & fetch", () => {
  it("persists valid backend URLs and rejects invalid ones", () => {
    expect(setBackendBaseUrl("https://api.chordlab.example/").ok).toBe(true);
    expect(getBackendBaseUrl()).toBe("https://api.chordlab.example");

    expect(setBackendBaseUrl("not-a-url").ok).toBe(false);
    expect(getBackendBaseUrl()).toBe("https://api.chordlab.example");
  });

  it("sends Authorization Bearer token only once without cross-host fallback retries", async () => {
    localStorage.setItem("chordlab-user-token", "tok_test_123");
    localStorage.setItem("chordlab_backend_url", "https://api.chordlab.example");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("Network error"));

    await expect(backendFetch("/api/auth/me")).rejects.toThrow("Network error");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0]!;
    expect(calledUrl).toBe("https://api.chordlab.example/api/auth/me");
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer tok_test_123");
  });
});
