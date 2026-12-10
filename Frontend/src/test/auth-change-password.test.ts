import { beforeEach, describe, expect, it, vi } from "vitest";

const { patchMock } = vi.hoisted(() => ({
  patchMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    patch: patchMock,
  },
  ApiError: class ApiError extends Error {},
}));

import { changePassword } from "@/services/auth";
import type { Session } from "@/types";

const adminSession: Session = {
  userId: "1",
  fullName: "Admin Test",
  email: "admin@example.com",
  mobile: "9876543210",
  role: "admin",
  signedInAt: "2026-01-01T00:00:00.000Z",
};

const userSession: Session = {
  ...adminSession,
  userId: "2",
  fullName: "User Test",
  email: "user@example.com",
  role: "user",
};

describe("changePassword service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    patchMock.mockResolvedValue({ success: true });
  });

  it("uses the Admin password endpoint for an Admin session", async () => {
    await changePassword(adminSession, "OldPass123!", "NewPass123!");

    expect(patchMock).toHaveBeenCalledWith("/admin/change-password", {
      currentPassword: "OldPass123!",
      newPassword: "NewPass123!",
      confirmPassword: "NewPass123!",
    });
  });

  it("uses the User password endpoint for a User session", async () => {
    await changePassword(userSession, "OldPass123!", "NewPass123!");

    expect(patchMock).toHaveBeenCalledWith("/users/change-password", {
      currentPassword: "OldPass123!",
      newPassword: "NewPass123!",
      confirmPassword: "NewPass123!",
    });
  });

  it("rejects an invalid session before making an API request", async () => {
    await expect(
      changePassword(
        { ...userSession, role: "unknown" as Session["role"] },
        "old",
        "new",
      ),
    ).rejects.toThrow("Your session is invalid. Please sign in again.");

    expect(patchMock).not.toHaveBeenCalled();
  });

  it("surfaces an unsuccessful API response", async () => {
    patchMock.mockResolvedValueOnce({
      success: false,
      message: "Current password is incorrect",
    });

    await expect(
      changePassword(userSession, "wrong", "NewPass123!"),
    ).rejects.toThrow("Current password is incorrect");
  });

  it("propagates a rejected API request", async () => {
    patchMock.mockRejectedValueOnce(new Error("Request failed"));

    await expect(
      changePassword(userSession, "OldPass123!", "NewPass123!"),
    ).rejects.toThrow("Request failed");
  });
});