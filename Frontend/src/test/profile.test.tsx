
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProfilePage } from "@/pages/account/profile";
import { api } from "@/lib/api-client";
import type { Session } from "@/types";

vi.mock("@/lib/api-client", () => ({
  api: {
    get: vi.fn(),
    put: vi.fn(),
  },
}));

vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

vi.mock("@/services/auth", () => ({
  requestAdminEmailChange: vi.fn(),
  resendAdminEmailChangeOtp: vi.fn(),
  verifyAdminEmailChangeOtp: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const adminSession: Session = {
  userId: "10",
  fullName: "Admin Original",
  email: "admin@example.com",
  mobile: "9876543210",
  role: "admin",
  signedInAt: "2026-12-09T10:00:00.000Z",
};

const userSession: Session = {
  userId: "20",
  fullName: "User Original",
  email: "user@example.com",
  mobile: "9876543211",
  role: "user",
  signedInAt: "2026-12-09T10:00:00.000Z",
};

const adminProfile = {
  userId: 10,
  userName: "Admin Updated",
  email: "admin@example.com",
  phone: "9876543212",
  role: "Admin" as const,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const userProfile = {
  userId: 20,
  userName: "User Updated",
  email: "user@example.com",
  phone: "9876543213",
  role: "User" as const,
  createdAt: "2026-02-01T00:00:00.000Z",
};

describe("Profile Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads the Admin profile from the Admin endpoint", async () => {
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: { admin: adminProfile },
    });

    const onSessionChange = vi.fn();

    render(
      <ProfilePage
        session={adminSession}
        onSessionChange={onSessionChange}
      />,
    );

    expect(await screen.findByDisplayValue("Admin Updated")).toBeInTheDocument();

    expect(api.get).toHaveBeenCalledWith("/admin/me");

    expect(onSessionChange).toHaveBeenCalledWith({
      ...adminSession,
      fullName: "Admin Updated",
      mobile: "9876543212",
    });

    expect(screen.getByText("Admin email verification")).toBeInTheDocument();
  });

  it("loads the User profile from the User endpoint", async () => {
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: { user: userProfile },
    });

    const onSessionChange = vi.fn();

    render(
      <ProfilePage
        session={userSession}
        onSessionChange={onSessionChange}
      />,
    );

    expect(await screen.findByDisplayValue("User Updated")).toBeInTheDocument();

    expect(api.get).toHaveBeenCalledWith("/users/me");

    expect(onSessionChange).toHaveBeenCalledWith({
      ...userSession,
      fullName: "User Updated",
      mobile: "9876543213",
    });

    expect(
      screen.queryByText("Admin email verification"),
    ).not.toBeInTheDocument();
  });

  it("updates the Admin profile using the Admin endpoint", async () => {
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: { admin: adminProfile },
    });

    const updatedAdmin = {
      ...adminProfile,
      userName: "Admin New Name",
      phone: "9876543214",
    };

    vi.mocked(api.put).mockResolvedValue({
      success: true,
      data: { admin: updatedAdmin },
    });

    const onSessionChange = vi.fn();

    render(
      <ProfilePage
        session={adminSession}
        onSessionChange={onSessionChange}
      />,
    );

    await screen.findByDisplayValue("Admin Updated");

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    fireEvent.change(screen.getByLabelText(/^Full Name/), {
      target: { value: "Admin New Name" },
    });

    fireEvent.change(screen.getByLabelText(/^Mobile/), {
      target: { value: "9876543214" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(api.put).toHaveBeenCalledWith("/admin/me", {
        userName: "Admin New Name",
        phone: "9876543214",
      });
    });

    await waitFor(() => {
      expect(onSessionChange).toHaveBeenLastCalledWith({
        ...adminSession,
        fullName: "Admin New Name",
        mobile: "9876543214",
      });
    });

    expect(await screen.findByDisplayValue("Admin New Name")).toBeInTheDocument();
  });

  it("updates the User profile using the User endpoint", async () => {
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: { user: userProfile },
    });

    const updatedUser = {
      ...userProfile,
      userName: "User New Name",
      phone: "9876543215",
    };

    vi.mocked(api.put).mockResolvedValue({
      success: true,
      data: { user: updatedUser },
    });

    const onSessionChange = vi.fn();

    render(
      <ProfilePage
        session={userSession}
        onSessionChange={onSessionChange}
      />,
    );

    await screen.findByDisplayValue("User Updated");

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    fireEvent.change(screen.getByLabelText(/^Full Name/), {
      target: { value: "User New Name" },
    });

    fireEvent.change(screen.getByLabelText(/^Mobile/), {
      target: { value: "9876543215" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(api.put).toHaveBeenCalledWith("/users/me", {
        userName: "User New Name",
        phone: "9876543215",
      });
    });

    await waitFor(() => {
      expect(onSessionChange).toHaveBeenLastCalledWith({
        ...userSession,
        fullName: "User New Name",
        mobile: "9876543215",
      });
    });

    expect(await screen.findByDisplayValue("User New Name")).toBeInTheDocument();
  });
});
