import type { PropsWithChildren } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  apiGetMock,
  apiPutMock,
  fetchAllFamiliesMock,
  navigateMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
  apiPutMock: vi.fn(),
  fetchAllFamiliesMock: vi.fn(),
  navigateMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
    put: apiPutMock,
  },
}));

vi.mock("@/lib/family-api", () => ({
  fetchAllFamilies: fetchAllFamiliesMock,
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
  PersonalFields: ({
    register,
    errors,
    idPrefix,
  }: {
    register: (name: string) => Record<string, unknown>;
    errors?: { mobile?: { message?: string } };
    idPrefix: string;
  }) => (
    <div>
      <label htmlFor={`${idPrefix}-firstName`}>First Name</label>
      <input id={`${idPrefix}-firstName`} {...register("firstName")} />

      <label htmlFor={`${idPrefix}-lastName`}>Last Name</label>
      <input id={`${idPrefix}-lastName`} {...register("lastName")} />

      <label htmlFor={`${idPrefix}-gender`}>Gender</label>
      <select id={`${idPrefix}-gender`} {...register("gender")}>
        <option value="">Select gender</option>
        <option value="male">Male</option>
        <option value="female">Female</option>
      </select>

      <label htmlFor={`${idPrefix}-dob`}>Date of Birth</label>
      <input id={`${idPrefix}-dob`} type="date" {...register("dob")} />

      <label htmlFor={`${idPrefix}-phone`}>Phone</label>
      <input id={`${idPrefix}-phone`} {...register("phone")} />

      <label htmlFor={`${idPrefix}-mobile`}>Mobile</label>
      <input id={`${idPrefix}-mobile`} {...register("mobile")} />
      {errors?.mobile?.message && <p>{errors.mobile.message}</p>}

      <label htmlFor={`${idPrefix}-email`}>Email</label>
      <input id={`${idPrefix}-email`} {...register("email")} />
    </div>
  ),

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
        <option value="8">Updated Gotra</option>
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

import { EditFamilyPage } from "@/pages/families/edit-family";

const family = {
  familyId: 10,
  referenceId: 25,
  familyName: "Rao Family",
  nativePlace: "Kasaragod",
  gotraId: 7,
  gotraName: "Test Gotra",
};

const familyDetails = {
  ...family,
  headPerson: {
    personId: 20,
    firstName: "Arjun",
    lastName: "Rao",
    fatherName: "Ramesh Rao",
    motherName: "Lakshmi Rao",
    gender: "male",
    dob: "1990-05-12",
    phoneNumber: "1234567",
    mobileNumber: "9876543210",
    email: "arjun@example.com",
    originalNative: "Kasaragod",
    currentAddress: "Bengaluru",
    gotraId: 7,
    sutraId: null,
    panchangSudhiId: null,
    vamshaId: null,
    maneDevruId: null,
    kulaDevathaId: null,
    poojaVrukshaId: null,
  },
};

function masterResponse() {
  return {
    success: true,
    data: [{ id: 7, name: "Test Gotra" }],
  };
}

async function chooseFamily() {
  fireEvent.click(
    await screen.findByRole("button", { name: /Rao Family/ }),
  );

  await screen.findByLabelText(/^Family Name/);
}

function fillValidUpdate() {
  fireEvent.change(screen.getByLabelText(/^Family Name/), {
    target: { value: "Updated Rao Family" },
  });

  fireEvent.change(screen.getByLabelText(/^First Name/), {
    target: { value: "Arjun Updated" },
  });

  fireEvent.change(screen.getByLabelText("Gotra"), {
    target: { value: "8" },
  });
}

describe("Edit Family Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    fetchAllFamiliesMock.mockResolvedValue([family]);
    apiGetMock.mockImplementation((url: string) => {
      if (url === "/families/10") {
        return Promise.resolve({
          success: true,
          data: { family: familyDetails },
        });
      }

      if (url.startsWith("/masters/")) {
        return Promise.resolve(masterResponse());
      }

      return Promise.resolve({ success: true, data: [] });
    });

    apiPutMock.mockResolvedValue({
      success: true,
      data: { family: familyDetails },
    });

    navigateMock.mockResolvedValue(undefined);
  });

  it("renders the family search page and loads the family list", async () => {
    render(<EditFamilyPage />);

    expect(
      screen.getByRole("heading", { name: "Edit Family" }),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("textbox", { name: "Search families" }),
    ).toBeInTheDocument();

    expect(
      await screen.findByRole("button", { name: /Rao Family/ }),
    ).toBeInTheDocument();

    expect(fetchAllFamiliesMock).toHaveBeenCalledTimes(1);
  });

  it("loads the selected family's complete details", async () => {
    render(<EditFamilyPage />);

    await chooseFamily();

    await waitFor(() => {
      expect(apiGetMock).toHaveBeenCalledWith("/families/10");
    });

    expect(screen.getByText("Rao Family")).toBeInTheDocument();
  });

  it("populates family and head-person fields from the API response", async () => {
    render(<EditFamilyPage />);

    await chooseFamily();

    expect(screen.getByLabelText(/^Family Name/)).toHaveValue("Rao Family");
    expect(screen.getByLabelText(/^Reference ID/)).toHaveValue("25");
    expect(screen.getByLabelText(/^Native Place/)).toHaveValue("Kasaragod");

    expect(screen.getByLabelText(/^First Name/)).toHaveValue("Arjun");
    expect(screen.getByLabelText(/^Last Name/)).toHaveValue("Rao");
    expect(screen.getByLabelText(/^Gender/)).toHaveValue("male");
    expect(screen.getByLabelText(/^Date of Birth/)).toHaveValue("1990-05-12");
    expect(screen.getByLabelText(/^Mobile/)).toHaveValue("9876543210");
    expect(screen.getByLabelText("Gotra")).toHaveValue("7");
  });

  it("submits the updated family and head-person payload", async () => {
    render(<EditFamilyPage />);

    await chooseFamily();
    fillValidUpdate();

    fireEvent.click(
      screen.getByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(apiPutMock).toHaveBeenCalledTimes(1);
    });

    expect(apiPutMock).toHaveBeenCalledWith(
      "/families/10",
      expect.objectContaining({
        family: expect.objectContaining({
          familyName: "Updated Rao Family",
          referenceId: 25,
          nativePlace: "Kasaragod",
          gotraId: 8,
        }),
        headPerson: expect.objectContaining({
          firstName: "Arjun Updated",
          gender: "male",
          gotraId: 8,
          mobileNumber: "9876543210",
          email: "arjun@example.com",
        }),
      }),
    );

    expect(toastSuccessMock).toHaveBeenCalled();
    await waitFor(() => {
      expect(fetchAllFamiliesMock).toHaveBeenCalledTimes(2);
    });
  });

  it("prevents an update when the mobile number is invalid", async () => {
    render(<EditFamilyPage />);

    await chooseFamily();

    fireEvent.change(screen.getByLabelText(/^Mobile/), {
      target: { value: "1234567890" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Save changes" }),
    );

    expect(
      await screen.findByText(
        "Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9.",
      ),
    ).toBeInTheDocument();

    expect(apiPutMock).not.toHaveBeenCalled();
  });

  it("shows the API error when the family update fails", async () => {
    apiPutMock.mockResolvedValueOnce({
      success: false,
      message: "Family update rejected",
    });

    render(<EditFamilyPage />);

    await chooseFamily();
    fillValidUpdate();

    fireEvent.click(
      screen.getByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Family update rejected",
      );
    });

    expect(toastSuccessMock).not.toHaveBeenCalled();
  });
});