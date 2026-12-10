import type { PropsWithChildren } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  apiPostMock,
  fetchAllFamiliesMock,
  fetchAllFamilyPeopleMock,
  navigateMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  apiPostMock: vi.fn(),
  fetchAllFamiliesMock: vi.fn(),
  fetchAllFamilyPeopleMock: vi.fn(),
  navigateMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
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
}));

vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

vi.mock("@/components/ui/motion", () => ({
  PageFade: ({ children }: PropsWithChildren) => <>{children}</>,
}));

vi.mock("@/components/ui/card", () => ({
  Card: ({ children }: PropsWithChildren) => <section>{children}</section>,
  CardContent: ({ children }: PropsWithChildren) => <div>{children}</div>,
  CardHeader: ({ children }: PropsWithChildren) => <div>{children}</div>,
  CardTitle: ({ children }: PropsWithChildren) => <h2>{children}</h2>,
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({
    children,
    ...props
  }: PropsWithChildren<Record<string, unknown>>) => (
    <button {...props}>{children}</button>
  ),
}));

vi.mock("@/components/ui/input", () => ({
  Input: (props: Record<string, unknown>) => <input {...props} />,
}));

vi.mock("@/components/ui/form-field", () => ({
  FormField: ({
    label,
    htmlFor,
    children,
  }: PropsWithChildren<{
    label: string;
    htmlFor: string;
    required?: boolean;
  }>) => (
    <div>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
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
  }: {
    id: string;
    value: string;
    onChange: (value: string) => void;
    options: Array<{ value: string; label: string }>;
    placeholder?: string;
  }) => (
    <select
      id={id}
      aria-label={id}
      value={value}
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

vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: () => <div data-testid="skeleton" />,
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
}));

import { AddRelationPage } from "@/pages/relationships/add-relation";

const families = [
  {
    familyId: 10,
    familyName: "Rao Family",
    referenceId: 25,
    nativePlace: "Kasaragod",
    gotraName: "Bharadwaj",
    totalMembers: 2,
    headPersonName: "Arjun Rao",
  },
  {
    familyId: 20,
    familyName: "Sharma Family",
    referenceId: 35,
    nativePlace: "Mysuru",
    gotraName: "Kashyap",
    totalMembers: 2,
    headPersonName: "Meera Sharma",
  },
];

const familyMembers: Record<number, Array<{
  personId: number;
  familyId: number;
  firstName: string;
  lastName: string;
  gender: string;
  fatherName: string | null;
  motherName: string | null;
}>> = {
  10: [
    {
      personId: 101,
      familyId: 10,
      firstName: "Arjun",
      lastName: "Rao",
      gender: "Male",
      fatherName: null,
      motherName: null,
    },
    {
      personId: 102,
      familyId: 10,
      firstName: "Kiran",
      lastName: "Rao",
      gender: "Male",
      fatherName: null,
      motherName: null,
    },
  ],
  20: [
    {
      personId: 201,
      familyId: 20,
      firstName: "Meera",
      lastName: "Sharma",
      gender: "Female",
      fatherName: null,
      motherName: null,
    },
    {
      personId: 202,
      familyId: 20,
      firstName: "Rahul",
      lastName: "Sharma",
      gender: "Male",
      fatherName: null,
      motherName: null,
    },
  ],
};

async function selectFamily(side: "A" | "B", familyName: string) {
  fireEvent.change(screen.getByLabelText(`Search family ${side}`), {
    target: { value: familyName },
  });

  const listbox = await screen.findByRole("listbox", {
    name: `Family search results for person ${side}`,
  });

  fireEvent.click(
    within(listbox).getByRole("option", { name: new RegExp(familyName) }),
  );

  await waitFor(() => {
    const familyId = familyName === "Rao Family" ? 10 : 20;
    expect(fetchAllFamilyPeopleMock).toHaveBeenCalledWith(familyId);
  });
}

async function selectPerson(
  side: "A" | "B",
  personName: string,
  familyName = side === "A" ? "Rao Family" : "Sharma Family",
) {
  const listboxes = await screen.findAllByRole("listbox", {
    name: `Members of ${familyName}`,
  });

  const listbox =
    side === "A" ? listboxes[0] : listboxes[listboxes.length - 1];

  if (!listbox) {
    throw new Error(`Members list not found for Person ${side}`);
  }

  fireEvent.click(
    within(listbox).getByRole("option", { name: new RegExp(personName) }),
  );
}

async function selectBothPeople() {
  await selectFamily("A", "Rao Family");
  await selectPerson("A", "Arjun Rao");

  await selectFamily("B", "Sharma Family");
  await selectPerson("B", "Meera Sharma");
}

describe("Add Relationship Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    fetchAllFamiliesMock.mockResolvedValue(families);

    fetchAllFamilyPeopleMock.mockImplementation((familyId: number) =>
      Promise.resolve(familyMembers[familyId] ?? []),
    );

    apiPostMock.mockResolvedValue({ success: true, data: {} });
    navigateMock.mockResolvedValue(undefined);
  });

  it("renders the page and loads available families", async () => {
    render(<AddRelationPage />);

    expect(
      screen.getByRole("heading", { name: "Add Relation" }),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("heading", { name: "Relationship type" }),
    ).toBeInTheDocument();

    expect(fetchAllFamiliesMock).toHaveBeenCalledTimes(1);

    const personAFamilies = await screen.findByRole("listbox", {
      name: "Family search results for person A",
    });

    expect(
      within(personAFamilies).getByRole("option", { name: /Rao Family/ }),
    ).toBeInTheDocument();
  });

  it("loads Person A family members after selecting a family", async () => {
    render(<AddRelationPage />);

    await selectFamily("A", "Rao Family");

    expect(
      await screen.findByRole("option", { name: /Arjun Rao/ }),
    ).toBeInTheDocument();

    expect(fetchAllFamilyPeopleMock).toHaveBeenCalledWith(10);
  });

  it("loads Person B family members independently", async () => {
    render(<AddRelationPage />);

    await selectFamily("B", "Sharma Family");

    expect(
      await screen.findByRole("option", { name: /Meera Sharma/ }),
    ).toBeInTheDocument();

    expect(fetchAllFamilyPeopleMock).toHaveBeenCalledWith(20);
  });

  it("updates the relationship preview when both people and a type are selected", async () => {
    render(<AddRelationPage />);

    await selectBothPeople();

    fireEvent.change(screen.getByLabelText("rel-type"), {
      target: { value: "father" },
    });

    expect(screen.getAllByText("Arjun Rao")).toHaveLength(2);
    expect(screen.getAllByText("Meera Sharma")).toHaveLength(2);

    expect(
      screen.getByText(
        /“Meera Sharma” is recorded as father of “Arjun Rao”/,
      ),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: "Add Relationship" }),
    ).toBeEnabled();
  });

  it("prevents saving when the same person is selected on both sides", async () => {
    render(<AddRelationPage />);

    await selectFamily("A", "Rao Family");
    await selectPerson("A", "Arjun Rao");

    await selectFamily("B", "Rao Family");
    await selectPerson("B", "Arjun Rao", "Rao Family");

    fireEvent.change(screen.getByLabelText("rel-type"), {
      target: { value: "father" },
    });

    expect(
      screen.getByRole("alert"),
    ).toHaveTextContent(
      "The same person is selected on both sides",
    );

    expect(
      screen.getByRole("button", { name: "Add Relationship" }),
    ).toBeDisabled();

    expect(apiPostMock).not.toHaveBeenCalled();
  });

  it("saves the selected relationship using the correct backend relation type", async () => {
    render(<AddRelationPage />);

    await selectBothPeople();

    fireEvent.change(screen.getByLabelText("rel-type"), {
      target: { value: "father" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Add Relationship" }),
    );

    await waitFor(() => {
      expect(apiPostMock).toHaveBeenCalledTimes(1);
    });

    expect(apiPostMock).toHaveBeenCalledWith(
      "/persons/101/relations",
      {
        relatedPersonId: 201,
        relationType: "Father",
      },
    );

    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Relationship added",
      expect.objectContaining({
        description: "Arjun Rao — Father — Meera Sharma",
      }),
    );

    expect(navigateMock).toHaveBeenCalledWith({ to: "/app/tree" });
  });

  it("does not save until both people and a relationship type are selected", async () => {
    render(<AddRelationPage />);

    expect(
      screen.getByRole("button", { name: "Add Relationship" }),
    ).toBeDisabled();

    await selectFamily("A", "Rao Family");
    await selectPerson("A", "Arjun Rao");

    expect(
      screen.getByRole("button", { name: "Add Relationship" }),
    ).toBeDisabled();

    expect(apiPostMock).not.toHaveBeenCalled();
  });

  it("shows an error when the relationship API request fails", async () => {
    apiPostMock.mockRejectedValue(new Error("Relationship already exists"));

    render(<AddRelationPage />);

    await selectBothPeople();

    fireEvent.change(screen.getByLabelText("rel-type"), {
      target: { value: "father" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Add Relationship" }),
    );

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Relationship already exists",
      );
    });

    expect(navigateMock).not.toHaveBeenCalled();
  });
});