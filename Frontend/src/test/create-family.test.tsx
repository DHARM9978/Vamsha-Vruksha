import type { PropsWithChildren } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  apiGetMock,
  apiPostMock,
  navigateMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
  apiPostMock: vi.fn(),
  navigateMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
    post: apiPostMock,
  },
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
  Link: ({
    children,
    to,
  }: PropsWithChildren<{ to: string }>) => (
    <a href={to}>{children}</a>
  ),
}));

vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

vi.mock("@/components/ui/motion", () => ({
  PageFade: ({ children }: PropsWithChildren) => <>{children}</>,
}));

vi.mock("@/components/shared/person-fields", () => ({
  CulturalFields: ({
    value,
    onChange,
  }: {
    value: { gotra: string };
    onChange: (patch: { gotra: string }) => void;
  }) => (
    <label>
      Gotra
      <select
        aria-label="Gotra"
        value={value.gotra}
        onChange={(event) =>
          onChange({ gotra: event.target.value })
        }
      >
        <option value="">Select Gotra</option>
        <option value="7">Test Gotra</option>
      </select>
    </label>
  ),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
}));

import { CreateFamilyPage } from "@/pages/families/create-family";

function masterResponse() {
  return {
    success: true,
    data: [{ id: 7, name: "Test Gotra" }],
  };
}

function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText(/^Family Name/), {
    target: { value: "Rao Family" },
  });

  fireEvent.change(screen.getByLabelText(/^First Name/), {
    target: { value: "Arjun" },
  });

  fireEvent.change(screen.getByLabelText(/^Gender/), {
    target: { value: "male" },
  });

  fireEvent.change(screen.getByLabelText("Gotra"), {
    target: { value: "7" },
  });
}

describe("Create Family Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    apiGetMock.mockResolvedValue(masterResponse());
    apiPostMock.mockResolvedValue({
      success: true,
      data: { family: { familyId: 10 } },
    });

    navigateMock.mockResolvedValue(undefined);
  });

  it("renders the family creation form", async () => {
    render(<CreateFamilyPage />);

    expect(
      screen.getByRole("heading", { name: "Create Family" }),
    ).toBeInTheDocument();

    expect(
      screen.getByLabelText(/^Family Name/),
    ).toBeInTheDocument();

    expect(
      screen.getByLabelText(/^First Name/),
    ).toBeInTheDocument();

    expect(
      screen.getByLabelText(/^Gender/),
    ).toBeInTheDocument();

    expect(
      await screen.findByLabelText("Gotra"),
    ).toBeInTheDocument();
  });

  it("loads all seven heritage master lists", async () => {
    render(<CreateFamilyPage />);

    await waitFor(() => {
      expect(apiGetMock).toHaveBeenCalledTimes(7);
    });

    expect(apiGetMock).toHaveBeenCalledWith("/masters/gotra");
    expect(apiGetMock).toHaveBeenCalledWith("/masters/sutra");
    expect(apiGetMock).toHaveBeenCalledWith("/masters/vamsha");
    expect(apiGetMock).toHaveBeenCalledWith("/masters/kula-devatha");
    expect(apiGetMock).toHaveBeenCalledWith("/masters/mane-devru");
    expect(apiGetMock).toHaveBeenCalledWith("/masters/panchang-sudhi");
    expect(apiGetMock).toHaveBeenCalledWith("/masters/pooja-vruksha");

    expect(
      await screen.findByRole("button", { name: "Create Family" }),
    ).toBeEnabled();
  });

  it("does not submit when required family and head-person fields are missing", async () => {
    render(<CreateFamilyPage />);

    await screen.findByLabelText("Gotra");

    fireEvent.click(
      screen.getByRole("button", { name: "Create Family" }),
    );

    expect(
      await screen.findByText("Family name is required"),
    ).toBeInTheDocument();

    expect(
      await screen.findByText("First name is required"),
    ).toBeInTheDocument();

    expect(apiPostMock).not.toHaveBeenCalled();
  });

  it("submits normalized family and head-person data", async () => {
    render(<CreateFamilyPage />);

    await screen.findByLabelText("Gotra");
    fillRequiredFields();

    fireEvent.change(screen.getByLabelText(/^Phone/), {
      target: { value: "12-34567890abc" },
    });

    fireEvent.change(screen.getByLabelText(/^Mobile/), {
      target: { value: "98765-43210" },
    });

    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: "ARJUN@EXAMPLE.COM" },
    });

    fireEvent.change(screen.getByLabelText(/^Native Place/), {
      target: { value: "  Kasaragod  " },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Create Family" }),
    );

    await waitFor(() => {
      expect(apiPostMock).toHaveBeenCalledTimes(1);
    });

    expect(apiPostMock).toHaveBeenCalledWith(
      "/families",
      expect.objectContaining({
        family: expect.objectContaining({
          familyName: "Rao Family",
          nativePlace: "Kasaragod",
          gotraId: 7,
        }),
        headPerson: expect.objectContaining({
          firstName: "Arjun",
          gender: "male",
          phoneNumber: "1234567890",
          mobileNumber: "9876543210",
          email: "arjun@example.com",
          gotraId: 7,
        }),
      }),
    );

    expect(toastSuccessMock).toHaveBeenCalled();
    expect(navigateMock).toHaveBeenCalledWith({ to: "/app" });
  });

  it("shows an API error when family creation fails", async () => {
    apiPostMock.mockResolvedValueOnce({
      success: false,
      message: "Family reference already exists",
    });

    render(<CreateFamilyPage />);

    await screen.findByLabelText("Gotra");
    fillRequiredFields();

    fireEvent.click(
      screen.getByRole("button", { name: "Create Family" }),
    );

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Family reference already exists",
      );
    });

    expect(navigateMock).not.toHaveBeenCalled();
  });
});