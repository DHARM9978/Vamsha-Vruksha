
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  api,
  ApiError,
  tokenStorage,
} from "@/lib/api-client";

describe("API client JWT authentication", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    tokenStorage.clear();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    tokenStorage.clear();
  });

  const mockResponse = (
    body: unknown,
    status = 200
  ): Response => {
    return new Response(JSON.stringify(body), {
      status,
      headers: {
        "Content-Type": "application/json",
      },
    });
  };

  it("sends the JWT using the Authorization Bearer header", async () => {
    tokenStorage.set("test-jwt-token");

    vi.mocked(fetch).mockResolvedValue(
      mockResponse({ success: true })
    );

    await api.get("/auth/me");

    const call = vi.mocked(fetch).mock.calls[0];

    expect(call).toBeDefined();

    const options = call?.[1];
    const headers = new Headers(options?.headers);

    expect(headers.get("Authorization")).toBe(
      "Bearer test-jwt-token"
    );
  });

  it("does not send cookies with API requests", async () => {
    tokenStorage.set("test-jwt-token");

    vi.mocked(fetch).mockResolvedValue(
      mockResponse({ success: true })
    );

    await api.get("/auth/me");

    const call = vi.mocked(fetch).mock.calls[0];

    expect(call).toBeDefined();

    const options = call?.[1];

    expect(options?.credentials).toBe("omit");
  });

  it("does not attach a JWT to public requests", async () => {
    tokenStorage.set("test-jwt-token");

    vi.mocked(fetch).mockResolvedValue(
      mockResponse({ success: true })
    );

    await api.post(
      "/auth/login",
      {
        identifier: "user@example.com",
        password: "TestPassword123!",
      },
      { auth: false }
    );

    const call = vi.mocked(fetch).mock.calls[0];

    expect(call).toBeDefined();

    const options = call?.[1];
    const headers = new Headers(options?.headers);

    expect(headers.has("Authorization")).toBe(false);
    expect(options?.credentials).toBe("omit");
  });

  it("clears the stored token after an authenticated 401 response", async () => {
    tokenStorage.set("expired-jwt-token");

    vi.mocked(fetch).mockResolvedValue(
      mockResponse(
        {
          success: false,
          message: "Invalid or expired authentication token",
        },
        401
      )
    );

    await expect(
      api.get("/auth/me")
    ).rejects.toThrow(ApiError);

    expect(tokenStorage.get()).toBeNull();
  });

  it("does not clear the token when a public request returns 401", async () => {
    tokenStorage.set("test-jwt-token");

    vi.mocked(fetch).mockResolvedValue(
      mockResponse(
        {
          success: false,
          message: "Invalid credentials",
        },
        401
      )
    );

    await expect(
      api.post(
        "/auth/login",
        {
          identifier: "user@example.com",
          password: "wrong",
        },
        { auth: false }
      )
    ).rejects.toThrow(ApiError);

    expect(tokenStorage.get()).toBe("test-jwt-token");
  });
});
