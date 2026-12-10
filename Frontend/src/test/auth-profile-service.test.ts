
import { beforeEach, describe, expect, it, vi } from "vitest";

const { putMock } = vi.hoisted(() => ({
  putMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    put: putMock,
  },
  ApiError: class ApiError extends Error {},
}));

import { updateProfile } from "@/services/auth";
import type { Session } from "@/types";

const adminSession: Session = {
  userId: "41",
  fullName: "Admin Before",
  email: "admin@example.com",
  mobile: "9876543210",
  role: "admin",
  signedInAt: "2026-12-01T10:00:00.000Z",
};

const userSession: Session = {
  ...adminSession,
  userId: "52",
  fullName: "User Before",
  email: "user@example.com",
  role: "user",
};

const profileResponse = (role: "Admin" | "User", userId: number) => ({
  success: true,
  data: {
    user: {
      userId,
      userName: "Updated Name",
      email: role === "Admin" ? "admin@example.com" : "user@example.com",
      phone: "9123456780",
      role,
    },
  },
});

describe("updateProfile service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("uses the Admin profile endpoint and refreshes the Admin session", async () => {
    putMock.mockResolvedValueOnce(profileResponse("Admin", 41));

    const updated = await updateProfile(adminSession, {
      fullName: "  Updated Name  ",
      mobile: " 9123456780 ",
    });

    expect(putMock).toHaveBeenCalledWith("/admin/me", {
      userName: "Updated Name",
      phone: "9123456780",
    });
    expect(updated).toMatchObject({
      userId: "41",
      fullName: "Updated Name",
      role: "admin",
      signedInAt: adminSession.signedInAt,
    });
    expect(JSON.parse(localStorage.getItem("vv.auth.session") || "null")).toEqual(updated);
  });

  it("uses the User profile endpoint and refreshes the User session", async () => {
    putMock.mockResolvedValueOnce(profileResponse("User", 52));

    const updated = await updateProfile(userSession, {
      fullName: "Updated Name",
      mobile: "9123456780",
    });

    expect(putMock).toHaveBeenCalledWith("/users/me", {
      userName: "Updated Name",
      phone: "9123456780",
    });
    expect(updated).toMatchObject({
      userId: "52",
      fullName: "Updated Name",
      role: "user",
      signedInAt: userSession.signedInAt,
    });
  });
});
