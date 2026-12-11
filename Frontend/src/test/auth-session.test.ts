
import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiPostMock, tokenGetMock, tokenSetMock, tokenClearMock } =
  vi.hoisted(() => ({
    apiPostMock: vi.fn(),
    tokenGetMock: vi.fn(),
    tokenSetMock: vi.fn(),
    tokenClearMock: vi.fn(),
  }));

vi.mock("@/lib/api-client", () => ({
  api: {
    post: apiPostMock,
  },
  ApiError: class ApiError extends Error {},
  tokenStorage: {
    get: tokenGetMock,
    set: tokenSetMock,
    clear: tokenClearMock,
  },
}));

vi.mock("@/services/data", () => ({
  resetDemoData: vi.fn(),
}));

import {
  getSession,
  signIn,
  signOut,
} from "@/services/auth";

const adminBackendUser = {
  userId: 101,
  userName: "Admin Test",
  email: "admin@example.com",
  phone: "9876543210",
  role: "Admin" as const,
};

const userBackendUser = {
  userId: 202,
  userName: "User Test",
  email: "user@example.com",
  phone: null,
  role: "User" as const,
};

const testToken = "test-jwt-token";

describe("Authentication session service", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    localStorage.clear();
    sessionStorage.clear();

    tokenGetMock.mockImplementation(() =>
      sessionStorage.getItem("vv.auth.token"),
    );

    tokenSetMock.mockImplementation((token: string) => {
      sessionStorage.setItem("vv.auth.token", token);
    });

    tokenClearMock.mockImplementation(() => {
      sessionStorage.removeItem("vv.auth.token");
      localStorage.removeItem("vv.auth.token");
      localStorage.removeItem("vv.auth.session");
    });
  });

  it("maps Admin login response and stores the JWT and session", async () => {
    apiPostMock.mockResolvedValueOnce({
      success: true,
      data: {
        token: testToken,
        user: adminBackendUser,
      },
    });

    const session = await signIn(
      " admin@example.com ",
      "Pass123!",
    );

    expect(apiPostMock).toHaveBeenCalledWith(
      "/auth/login",
      {
        identifier: "admin@example.com",
        password: "Pass123!",
      },
      { auth: false },
    );

    expect(session).toMatchObject({
      userId: "101",
      fullName: "Admin Test",
      email: "admin@example.com",
      mobile: "9876543210",
      role: "admin",
    });

    expect(tokenSetMock).toHaveBeenCalledWith(testToken);

    expect(
      sessionStorage.getItem("vv.auth.token"),
    ).toBe(testToken);

    expect(getSession()).toEqual(session);

    expect(
      localStorage.getItem("vv.auth.token"),
    ).toBeNull();
  });

  it("maps User login response and handles a missing phone number", async () => {
    apiPostMock.mockResolvedValueOnce({
      success: true,
      data: {
        token: testToken,
        user: userBackendUser,
      },
    });

    const session = await signIn(
      "9876543210",
      "Pass123!",
    );

    expect(session).toMatchObject({
      userId: "202",
      mobile: "",
      role: "user",
    });

    expect(tokenSetMock).toHaveBeenCalledWith(testToken);
  });

  it("rejects an unsuccessful login response", async () => {
    apiPostMock.mockResolvedValueOnce({
      success: false,
      message: "Invalid credentials",
    });

    await expect(
      signIn("user@example.com", "wrong"),
    ).rejects.toThrow("Invalid credentials");

    expect(getSession()).toBeNull();
    expect(tokenSetMock).not.toHaveBeenCalled();
  });

  it("rejects a successful response without a user", async () => {
    apiPostMock.mockResolvedValueOnce({
      success: true,
      data: {
        token: testToken,
      },
    });

    await expect(
      signIn("user@example.com", "Pass123!"),
    ).rejects.toThrow(
      "Invalid login response received from server.",
    );

    expect(getSession()).toBeNull();
    expect(tokenSetMock).not.toHaveBeenCalled();
  });

  it("rejects a successful response without a JWT", async () => {
    apiPostMock.mockResolvedValueOnce({
      success: true,
      data: {
        user: adminBackendUser,
      },
    });

    await expect(
      signIn("admin@example.com", "Pass123!"),
    ).rejects.toThrow(
      "Invalid login response received from server.",
    );

    expect(tokenSetMock).not.toHaveBeenCalled();
  });

  it("rejects an unsupported backend role", async () => {
    apiPostMock.mockResolvedValueOnce({
      success: true,
      data: {
        token: testToken,
        user: {
          ...userBackendUser,
          role: "Manager",
        },
      },
    });

    await expect(
      signIn("user@example.com", "Pass123!"),
    ).rejects.toThrow(
      "The server returned an unsupported user role.",
    );

    expect(tokenSetMock).not.toHaveBeenCalled();
    expect(getSession()).toBeNull();
  });

  it("returns null when cached session JSON is corrupted", () => {
    localStorage.setItem(
      "vv.auth.session",
      "{not-json",
    );

    sessionStorage.setItem(
      "vv.auth.token",
      testToken,
    );

    expect(getSession()).toBeNull();
  });

  it("does not return a cached profile without a JWT", () => {
    localStorage.setItem(
      "vv.auth.session",
      JSON.stringify({ userId: "101" }),
    );

    expect(getSession()).toBeNull();
  });

  it("clears local session data even when logout API fails", async () => {
    localStorage.setItem(
      "vv.auth.session",
      JSON.stringify({ userId: "101" }),
    );

    localStorage.setItem(
      "vv.auth.token",
      "legacy-token-placeholder",
    );

    sessionStorage.setItem(
      "vv.auth.token",
      testToken,
    );

    apiPostMock.mockRejectedValueOnce(
      new Error("Network unavailable"),
    );

    await expect(signOut()).rejects.toThrow(
      "Network unavailable",
    );

    expect(apiPostMock).toHaveBeenCalledWith(
      "/auth/logout",
      undefined,
    );

    expect(
      localStorage.getItem("vv.auth.session"),
    ).toBeNull();

    expect(
      localStorage.getItem("vv.auth.token"),
    ).toBeNull();

    expect(
      sessionStorage.getItem("vv.auth.token"),
    ).toBeNull();
  });
});
