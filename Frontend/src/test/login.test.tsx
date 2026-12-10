import type { PropsWithChildren, AnchorHTMLAttributes } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LoginPage } from "@/pages/auth/login";
import type { Session } from "@/types";

const {
  signInMock,
  getSessionMock,
  navigateMock,
  toastSuccessMock,
} = vi.hoisted(() => ({
  signInMock: vi.fn(),
  getSessionMock: vi.fn(),
  navigateMock: vi.fn(),
  toastSuccessMock: vi.fn(),
}));

vi.mock("@/services/auth", () => ({
  signIn: signInMock,
  getSession: getSessionMock,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
  Link: ({
    children,
    to,
    ...props
  }: PropsWithChildren<
    { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>
  >) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock },
}));

vi.mock("@/components/layout/theme-toggle", () => ({
  ThemeToggle: () => (
    <button type="button" aria-label="Theme toggle" />
  ),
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

function enterCredentials(
  identifier = "user@example.com",
  password = "Pass123!",
) {
  fireEvent.change(
    screen.getByLabelText(/^Email or Mobile Number/),
    { target: { value: identifier } },
  );

  fireEvent.change(
    screen.getByLabelText(/^Password/),
    { target: { value: password } },
  );
}

describe("Login Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    getSessionMock.mockReturnValue(null);
    signInMock.mockResolvedValue(userSession);
    navigateMock.mockResolvedValue(undefined);
  });

  it("renders the login form and account links", () => {
    render(<LoginPage />);

    expect(
      screen.getByRole("heading", { name: "Sign in" }),
    ).toBeInTheDocument();

    expect(
      screen.getByLabelText(/^Email or Mobile Number/),
    ).toBeInTheDocument();

    expect(
      screen.getByLabelText(/^Password/),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: /Sign in/i }),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("link", { name: "Forgot password?" }),
    ).toHaveAttribute("href", "/forgot-password");

    expect(
      screen.getByRole("link", { name: "Create account" }),
    ).toHaveAttribute("href", "/signup");
  });

  it("validates missing identifier and password", async () => {
    render(<LoginPage />);

    fireEvent.click(
      screen.getByRole("button", { name: /Sign in/i }),
    );

    expect(
      await screen.findByText("Enter your email or mobile number"),
    ).toBeInTheDocument();

    expect(
      await screen.findByText("Password is required"),
    ).toBeInTheDocument();

    expect(signInMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid email or mobile number", async () => {
    render(<LoginPage />);

    enterCredentials("12345", "Pass123!");

    fireEvent.click(
      screen.getByRole("button", { name: /Sign in/i }),
    );

    expect(
      await screen.findByText(
        "Enter a valid email or 10-digit mobile number",
      ),
    ).toBeInTheDocument();

    expect(signInMock).not.toHaveBeenCalled();
  });

  it("submits trimmed credentials and redirects after successful login", async () => {
    render(<LoginPage />);

    enterCredentials("  user@example.com  ", "Pass123!");

    fireEvent.click(
      screen.getByRole("button", { name: /Sign in/i }),
    );

    await waitFor(() => {
      expect(signInMock).toHaveBeenCalledWith(
        "user@example.com",
        "Pass123!",
      );

      expect(navigateMock).toHaveBeenCalledWith({
        to: "/app",
        replace: true,
      });
    });

    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Welcome back, User",
      {
        description: "Signed in as User.",
      },
    );
  });

  it("shows the authentication error after failed login", async () => {
    signInMock.mockRejectedValueOnce(
      new Error("Invalid credentials"),
    );

    render(<LoginPage />);
    enterCredentials();

    fireEvent.click(
      screen.getByRole("button", { name: /Sign in/i }),
    );

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("Invalid credentials");

    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("redirects an already signed-in user to the application", async () => {
    getSessionMock.mockReturnValue(adminSession);

    render(<LoginPage />);

    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith({
        to: "/app",
        replace: true,
      });
    });

    expect(signInMock).not.toHaveBeenCalled();
  });
});