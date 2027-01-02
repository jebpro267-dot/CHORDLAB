import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/lib/auth";
import { AuthScreen } from "../AuthScreen";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("AuthScreen security", () => {
  it("scrubs legacy plaintext password keys and renders empty fields without hardcoded creds", () => {
    localStorage.setItem("chordlab-saved-password", "legacy-secret");
    localStorage.setItem("chordlab_admin_password", "legacy-admin-secret");
    localStorage.setItem("chordlab_admin_username", "legacy-admin");

    render(
      <AuthProvider>
        <AuthScreen />
      </AuthProvider>,
    );

    expect(localStorage.getItem("chordlab-saved-password")).toBeNull();
    expect(localStorage.getItem("chordlab_admin_password")).toBeNull();
    expect(localStorage.getItem("chordlab_admin_username")).toBeNull();

    const emailInput = screen.getByLabelText(/Email or Username/i) as HTMLInputElement;
    const passInput = screen.getByLabelText(/Password/i) as HTMLInputElement;
    expect(emailInput.value).toBe("");
    expect(passInput.value).toBe("");
  });

  it("never stores password in localStorage after signing in", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          token: "tok_abc",
          account: { id: "u1", email: "musician@example.com", role: "user" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    render(
      <AuthProvider>
        <AuthScreen />
      </AuthProvider>,
    );

    fireEvent.change(screen.getByLabelText(/Email or Username/i), {
      target: { value: "musician@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: "SuperSecret99!" },
    });
    const submitBtn = screen
      .getAllByRole("button", { name: /^Sign in$/i })
      .find((btn) => btn.getAttribute("type") === "submit");
    expect(submitBtn).toBeDefined();
    fireEvent.click(submitBtn!);

    await waitFor(() => {
      expect(localStorage.getItem("chordlab-user-token")).toBe("tok_abc");
    });
    expect(localStorage.getItem("chordlab-saved-password")).toBeNull();
    const allValues = Object.values(localStorage);
    expect(allValues.some((v) => String(v).includes("SuperSecret99!"))).toBe(false);
  });

  it("supports explicit offline mode without storing a fake auth token", () => {
    render(
      <AuthProvider>
        <AuthScreen />
      </AuthProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Continue offline/i }));
    expect(localStorage.getItem("chordlab-offline-mode")).toBe("1");
    expect(localStorage.getItem("chordlab-user-token")).toBeNull();
  });
});
