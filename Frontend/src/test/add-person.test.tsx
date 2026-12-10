import type { PropsWithChildren } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  apiGetMock,
  apiPostMock,
  fetchAllFamiliesMock,
  fetchAllFamilyPeopleMock,
  navigateMock,
  toastSuccessMock,
  toastErrorMock,
  toastWarningMock,
} = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
  apiPostMock: vi.fn(),
  fetchAllFamiliesMock: vi.fn(),
  fetchAllFamilyPeopleMock: vi.fn(),
  navigateMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastWarningMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
    post: apiPostMock,
  },
}));

vi.mock("@/lib/family-api", () => ({
  fetchAllFamilies: fetchAllFamiliesMock,
}));

vi.mock("@/lib/person-api", () => ({
  fetchAllFamilyPeople: fetchAllFamilyPeopleMock,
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

vi.mock("framer-motion", () => ({
  AnimatePresence: ({ children }: PropsWithChildren) => <>{children}</>,
  motion: {
    div: ({ children }: PropsWithChildren) => <div>{children}</div>,
  },
}));

vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

vi.mock("@/components/ui/motion", () => ({
  PageFade: ({ children }: PropsWithChildren) => <>{children}</>,
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({
    children,
    asChild,
    ...props
  }: PropsWithChildren<Record<string, unknown> & { asChild?: boolean }>) =>
    asChild ? <>{children}</> : <button {...props}>{children}</button>,
}));

vi.mock("@/components/ui/card", () => ({
  Card: ({ children }: PropsWithChildren) => <section>{children}</section>,
  CardContent: ({ children }: PropsWithChildren) => <div>{children}</div>,
  CardHeader: ({ children }: PropsWithChildren) => <div>{children}</div>,
  CardTitle: ({ children }: PropsWithChildren) => <h2>{children}</h2>,
}));

vi.mock("@/components/ui/input", () => ({
  Input: (props: Record<string, unknown>) => <input {...props} />,
}));

vi.mock("@/components/ui/form-field", () => ({
  FormField: ({
    label,
    htmlFor,
    error,
    children,
  }: PropsWithChildren<{
    label: string;
    htmlFor: string;
    error?: string;
  }>) => (
    <div>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {error && <p>{error}</p>}
    </div>
  ),
}));

vi.mock("@/components/ui/searchable-select", () => ({
  SearchableSelect: ({
    id,
    value,
    onChange,
    options,
    placeholder,
    disabled,
  }: {
    id: string;
    value: string;
    onChange: (value: string) => void;
    options: Array<{ value: string; label: string }>;
    placeholder?: string;
    disabled?: boolean;
  }) => (
    <select
      id={id}
      aria-label={id}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{placeholder ?? "Select"}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

vi.mock("@/components/shared/person-fields", () => ({
  PersonalFields: ({
    register,
    errors,
    idPrefix,
  }: {
    register: (name: string) => Record<string, unknown>;
    errors: Record<string, { message?: string } | undefined>;
    idPrefix: string;
  }) => {
    const fields: Array<[string, string]> = [
      ["firstName", "First Name"],
      ["lastName", "Last Name"],
      ["fatherName", "Father Name"],
      ["motherName", "Mother Name"],
      ["dob", "Date of Birth"],
      ["phone", "Phone"],
      ["mobile", "Mobile"],
      ["email", "Email"],
      ["originalNative", "Original Native"],
      ["currentAddress", "Current Address"],
    ];

    return (
      <div>
        {fields.map(([name, label]) => (
          <div key={name}>
            <label htmlFor={`${idPrefix}-${name}`}>{label}</label>
            <input id={`${idPrefix}-${name}`} {...register(name)} />
            {errors[name]?.message && <p>{errors[name]?.message}</p>}
          </div>
        ))}

        <label htmlFor={`${idPrefix}-gender`}>Gender</label>
        <select id={`${idPrefix}-gender`} {...register("gender")}>
          <option value="">Select gender</option>
          <option value="male">Male</option>
          <option value="female">Female</option>
        </select>
        {errors["gender"]?.message && <p>{errors["gender"]?.message}</p>}
      </div>
    );
  },

  CulturalFields: ({
    value,
    onChange,
    options,
    errors,
  }: {
    value: Record<string, string>;
    onChange: (patch: Record<string, string>) => void;
    options: Record<string, Array<{ value: string; label: string }>>;
    errors: Record<string, string>;
  }) => (
    <div>
      <label htmlFor="ap-cultural-gotra">Gotra</label>
      <select
        id="ap-cultural-gotra"
        aria-label="Gotra"
        value={value["gotra"]}
        onChange={(event) => onChange({ gotra: event.target.value })}
      >
        <option value="">Select Gotra</option>
        {(options["gotra"] ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {errors["gotra"] && <p>{errors["gotra"]}</p>}
    </div>
  ),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
    warning: toastWarningMock,
  },
}));

import { AddPersonPage } from "@/pages/people/add-person";

const family = {
  familyId: 10,
  headPersonId: 20,
  familyName: "Rao Family",
  referenceId: 25,
  nativePlace: "Kasaragod",
  gotraId: 7,
};

const members = [
  {
    personId: 20,
    familyId: 10,
    firstName: "Arjun",
    lastName: "Rao",
    gender: "Male",
    gotraId: 7,
    sutraId: 8,
  },
  {
    personId: 30,
    familyId: 10,
    firstName: "Meera",
    lastName: "Rao",
    gender: "Female",
    gotraId: 7,
  },
];

const masterEndpoints = [
  "/masters/gotra",
  "/masters/sutra",
  "/masters/vamsha",
  "/masters/kula-devatha",
  "/masters/mane-devru",
  "/masters/panchang-sudhi",
  "/masters/pooja-vruksha",
];

function masterResponse() {
  return {
    success: true,
    data: [{ id: 7, name: "Test Gotra" }],
  };
}

async function selectFamily() {
  fireEvent.click(
    await screen.findByRole("button", { name: /Rao Family/ }),
  );

  await screen.findByRole("status").catch(() => undefined);

  await waitFor(() => {
    expect(fetchAllFamilyPeopleMock).toHaveBeenCalledWith(10);
  });
}

function fillPersonDetails() {
  fireEvent.change(screen.getByLabelText("First Name"), {
    target: { value: "Kiran" },
  });

  fireEvent.change(screen.getByLabelText("Gender"), {
    target: { value: "male" },
  });
}

function selectRequiredRelationship() {
  fireEvent.change(screen.getByLabelText("ap-rel-type"), {
    target: { value: "son" },
  });

  fireEvent.change(screen.getByLabelText("ap-rel-member"), {
    target: { value: "20" },
  });
}

describe("Add Person Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    fetchAllFamiliesMock.mockResolvedValue([family]);
    fetchAllFamilyPeopleMock.mockResolvedValue(members);
    apiGetMock.mockResolvedValue(masterResponse());

    apiPostMock.mockImplementation((url: string) => {
      if (url === "/families/10/persons") {
        return Promise.resolve({
          success: true,
          data: { person: { personId: 40, familyId: 10 } },
        });
      }

      return Promise.resolve({
        success: true,
        data: { relation: {} },
      });
    });

    navigateMock.mockResolvedValue(undefined);
  });

  it("renders the page and loads families and all seven heritage master lists", async () => {
    render(<AddPersonPage />);

    expect(
      screen.getByRole("heading", { name: "Add Person" }),
    ).toBeInTheDocument();

    expect(
      screen.getByLabelText("Search families"),
    ).toBeInTheDocument();

    expect(
      await screen.findByRole("button", { name: /Rao Family/ }),
    ).toBeInTheDocument();

    expect(fetchAllFamiliesMock).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(apiGetMock).toHaveBeenCalledTimes(7);
    });

    for (const endpoint of masterEndpoints) {
      expect(apiGetMock).toHaveBeenCalledWith(endpoint);
    }
  });

  it("loads selected family members and inherits Gotra from the configured family head", async () => {
    render(<AddPersonPage />);

    await selectFamily();

    expect(
      await screen.findByText(/Cultural values have been prefilled from/),
    ).toBeInTheDocument();

    expect(screen.getAllByText("Arjun Rao")).toHaveLength(2);
    expect(screen.getByLabelText("Gotra")).toHaveValue("7");
  });

  it("blocks submission when Gotra is not selected", async () => {
    render(<AddPersonPage />);

    await selectFamily();
    fillPersonDetails();
    selectRequiredRelationship();

    fireEvent.change(screen.getByLabelText("Gotra"), {
      target: { value: "" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Add Person" }),
    );

    expect(
      await screen.findByText("Please select a valid Gotra."),
    ).toBeInTheDocument();

    expect(apiPostMock).not.toHaveBeenCalled();
    expect(toastErrorMock).toHaveBeenCalledWith(
      "Gotra is required. Please select a Gotra before adding this person.",
    );
  });

  it("blocks submission when the existing-member relationship is missing", async () => {
    render(<AddPersonPage />);

    await selectFamily();
    fillPersonDetails();

    fireEvent.click(
      screen.getByRole("button", { name: "Add Person" }),
    );

    expect(
      await screen.findByText("Please select a relationship type."),
    ).toBeInTheDocument();

    expect(
      screen.getByText("Please select an existing family member."),
    ).toBeInTheDocument();

    expect(apiPostMock).not.toHaveBeenCalled();
  });

  it("creates the person and then creates the selected family relationship", async () => {
    render(<AddPersonPage />);

    await selectFamily();
    fillPersonDetails();
    selectRequiredRelationship();

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "KIRAN@EXAMPLE.COM" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Add Person" }),
    );

    await waitFor(() => {
      expect(apiPostMock).toHaveBeenCalledTimes(2);
    });

    expect(apiPostMock).toHaveBeenNthCalledWith(
      1,
      "/families/10/persons",
      expect.objectContaining({
        firstName: "Kiran",
        gender: "Male",
        email: "kiran@example.com",
        gotraId: 7,
      }),
    );

    expect(apiPostMock).toHaveBeenNthCalledWith(
      2,
      "/persons/40/relations",
      {
        relatedPersonId: 20,
        relationType: "Son",
      },
    );

    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Person added successfully",
      expect.objectContaining({
        description: "Kiran has been added to Rao Family.",
      }),
    );

    expect(navigateMock).toHaveBeenCalledWith({ to: "/app" });
  });

  it("shows a partial-success warning when person creation succeeds but relationship creation fails", async () => {
    apiPostMock.mockImplementation((url: string) => {
      if (url === "/families/10/persons") {
        return Promise.resolve({
          success: true,
          data: { person: { personId: 40, familyId: 10 } },
        });
      }

      if (url === "/persons/40/relations") {
        return Promise.reject(new Error("Relationship service unavailable"));
      }

      return Promise.reject(new Error(`Unexpected API endpoint: ${url}`));
    });

    render(<AddPersonPage />);

    await selectFamily();
    fillPersonDetails();
    selectRequiredRelationship();

    fireEvent.click(
      screen.getByRole("button", { name: "Add Person" }),
    );

    await waitFor(() => {
      expect(apiPostMock).toHaveBeenCalledTimes(2);
    });

    expect(apiPostMock).toHaveBeenNthCalledWith(
      1,
      "/families/10/persons",
      expect.objectContaining({
        firstName: "Kiran",
        gender: "Male",
        gotraId: 7,
      }),
    );

    expect(apiPostMock).toHaveBeenNthCalledWith(
      2,
      "/persons/40/relations",
      {
        relatedPersonId: 20,
        relationType: "Son",
      },
    );

    await waitFor(() => {
      expect(toastWarningMock).toHaveBeenCalledWith(
        "Person added, but a relationship needs attention",
        expect.objectContaining({
          description: "Relationship service unavailable",
          duration: 8000,
        }),
      );
    });

    expect(toastSuccessMock).not.toHaveBeenCalled();
    expect(toastErrorMock).not.toHaveBeenCalled();
    expect(navigateMock).toHaveBeenCalledWith({ to: "/app" });
  });

});