import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChangePasswordPage } from "@/pages/account/change-password";
import type { Session } from "@/types";

const {
  changePasswordMock,
  signOutMock,
  navigateMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  changePasswordMock: vi.fn(),
  signOutMock: vi.fn(),
  navigateMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/services/auth", () => ({
  changePassword: changePasswordMock,
  signOut: signOutMock,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
}));

vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

vi.mock("@/components/ui/motion", () => ({
  PageFade: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
}));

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

const validPassword = "NewPass123!";

function fillValidForm() {
  fireEvent.change(screen.getByLabelText(/^Current Password/), {
    target: { value: "OldPass123!" },
  });
  fireEvent.change(screen.getByLabelText(/^New Password/), {
    target: { value: validPassword },
  });
  fireEvent.change(screen.getByLabelText(/^Confirm New Password/), {
    target: { value: validPassword },
  });
}

function renderPage(session: Session = userSession) {
  return render(<ChangePasswordPage session={session} />);
}

describe("Change Password Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    changePasswordMock.mockResolvedValue(undefined);
    signOutMock.mockResolvedValue(undefined);
    navigateMock.mockResolvedValue(undefined);
  });

  it("renders all password fields and the update action", () => {
    renderPage();

    expect(
      screen.getByRole("heading", { name: "Change Password" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^Current Password/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^New Password/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Confirm New Password/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Update password/i }),
    ).toBeInTheDocument();
  });

  it("does not submit when required fields are empty", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Update password/i }));

    await waitFor(() => {
      expect(changePasswordMock).not.toHaveBeenCalled();
    });

    expect(
      await screen.findByText("Enter your current password"),
    ).toBeInTheDocument();
  });

  it("rejects a new password that does not meet the password policy", async () => {
    renderPage();

    fireEvent.change(screen.getByLabelText(/^Current Password/), {
      target: { value: "OldPass123!" },
    });
    fireEvent.change(screen.getByLabelText(/^New Password/), {
      target: { value: "weak" },
    });
    fireEvent.change(screen.getByLabelText(/^Confirm New Password/), {
      target: { value: "weak" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Update password/i }));

    expect(
      await screen.findByText("Use at least 8 characters"),
    ).toBeInTheDocument();
    expect(changePasswordMock).not.toHaveBeenCalled();
  });

  it("rejects confirmation when the new passwords do not match", async () => {
    renderPage();

    fireEvent.change(screen.getByLabelText(/^Current Password/), {
      target: { value: "OldPass123!" },
    });
    fireEvent.change(screen.getByLabelText(/^New Password/), {
      target: { value: validPassword },
    });
    fireEvent.change(screen.getByLabelText(/^Confirm New Password/), {
      target: { value: "Different123!" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Update password/i }));

    expect(
      await screen.findByText("Passwords do not match"),
    ).toBeInTheDocument();
    expect(changePasswordMock).not.toHaveBeenCalled();
  });

  it.each([
    ["Admin", adminSession],
    ["User", userSession],
  ] as const)(
    "changes the %s password, signs out, and redirects to login",
    async (_role, session) => {
      renderPage(session);
      fillValidForm();

      fireEvent.click(
        screen.getByRole("button", { name: /Update password/i }),
      );

      await waitFor(() => {
        expect(changePasswordMock).toHaveBeenCalledWith(
          session,
          "OldPass123!",
          validPassword,
        );
        expect(signOutMock).toHaveBeenCalledTimes(1);
        expect(navigateMock).toHaveBeenCalledWith({
          to: "/login",
          replace: true,
        });
      });

      expect(toastSuccessMock).toHaveBeenCalledWith("Password changed", {
        description:
          "Your password has been updated. Please sign in again with your new password.",
      });
    },
  );

  it("shows the API error and does not sign out when password change fails", async () => {
    changePasswordMock.mockRejectedValueOnce(
      new Error("Current password is incorrect"),
    );

    renderPage();
    fillValidForm();

    fireEvent.click(
      screen.getByRole("button", { name: /Update password/i }),
    );

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Current password is incorrect",
      );
    });

    expect(signOutMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("still redirects after a successful password change if sign-out fails", async () => {
    signOutMock.mockRejectedValueOnce(new Error("Network unavailable"));

    renderPage();
    fillValidForm();

    fireEvent.click(
      screen.getByRole("button", { name: /Update password/i }),
    );

    await waitFor(() => {
      expect(changePasswordMock).toHaveBeenCalledTimes(1);
      expect(navigateMock).toHaveBeenCalledWith({
        to: "/login",
        replace: true,
      });
    });

    expect(toastSuccessMock).toHaveBeenCalled();
  });
});