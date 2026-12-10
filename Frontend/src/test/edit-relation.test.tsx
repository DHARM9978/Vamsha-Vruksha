
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditRelationPage } from "@/pages/relationships/edit-relation";

const {
  apiGetMock,
  apiPutMock,
  apiDeleteMock,
  fetchAllFamiliesMock,
  fetchAllFamilyPeopleMock,
  toastErrorMock,
  toastSuccessMock,
  navigateMock,
} = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
  apiPutMock: vi.fn(),
  apiDeleteMock: vi.fn(),
  fetchAllFamiliesMock: vi.fn(),
  fetchAllFamilyPeopleMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  navigateMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
    put: apiPutMock,
    delete: apiDeleteMock,
  },
}));

vi.mock("@/lib/family-api", () => ({
  fetchAllFamilies: fetchAllFamiliesMock,
}));

vi.mock("@/lib/person-api", () => ({
  fetchAllFamilyPeople: fetchAllFamilyPeopleMock,
}));

vi.mock("sonner", () => ({
  toast: {
    error: toastErrorMock,
    success: toastSuccessMock,
  },
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
}));

vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({
    title,
    description,
  }: {
    title: string;
    description?: string;
  }) => (
    <header>
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </header>
  ),
}));

vi.mock("@/components/ui/motion", () => ({
  PageFade: ({ children }: { children: React.ReactNode }) => <>{children}</>,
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
    id?: string;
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
      <option value="">{placeholder ?? "Select…"}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

const families = [
  {
    familyId: 10,
    referenceId: 25,
    familyName: "Rao Family",
    nativePlace: "Kasaragod",
  },
  {
    familyId: 20,
    referenceId: 35,
    familyName: "Sharma Family",
    nativePlace: "Mysuru",
  },
];

const arjun = {
  personId: 1,
  familyId: 10,
  firstName: "Arjun",
  lastName: "Rao",
  gender: "Male",
};

const kiran = {
  personId: 3,
  familyId: 10,
  firstName: "Kiran",
  lastName: "Rao",
  gender: "Male",
};

const meera = {
  personId: 2,
  familyId: 20,
  firstName: "Meera",
  lastName: "Sharma",
  gender: "Female",
};

const existingRelation = {
  relationId: 100,
  personId: 1,
  relatedPersonId: 2,
  relationType: "Husband-Wife" as const,
  direction: "OUTGOING" as const,
  relatedPerson: {
    firstName: "Meera",
    lastName: "Sharma",
    gender: "Female",
    familyId: 20,
    familyName: "Sharma Family",
    familyNativePlace: "Mysuru",
  },
};

function relationsResponse(relations = [existingRelation]) {
  return {
    success: true,
    data: {
      totalRelations: relations.length,
      relations,
    },
  };
}

function getRelatedPersonSelect() {
  return screen.getByRole("combobox", {
    name: "edit-rel-person-100",
  });
}

async function chooseFamilyAndPerson() {
  const familySearch = screen.getByRole("textbox", {
    name: "Search families",
  });

  fireEvent.change(familySearch, {
    target: { value: "Rao" },
  });

  const familyButton = await screen.findByRole("button", {
    name: /Rao Family/,
  });

  fireEvent.click(familyButton);

  const personButton = await screen.findByRole("button", {
    name: /Arjun Rao/,
  });

  fireEvent.click(personButton);

  await screen.findByText("Existing relationships");
  await screen.findByText("Meera Sharma");
}

async function openEditForm() {
  await chooseFamilyAndPerson();

  fireEvent.click(
    screen.getByRole("button", {
      name: /^Edit$/,
    }),
  );

  await screen.findByPlaceholderText(
    "Explain why this relationship is being corrected",
  );
}

describe("Edit Relationship Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    fetchAllFamiliesMock.mockResolvedValue(families);

    fetchAllFamilyPeopleMock.mockImplementation(
      async (familyId: number | string) => {
        return String(familyId) === "10" ? [arjun, kiran] : [meera];
      },
    );

    apiGetMock.mockImplementation(async (endpoint: string) => {
      if (endpoint.includes("/relationship-history")) {
        return {
          success: true,
          data: {
            totalChanges: 0,
            history: [],
          },
        };
      }

      if (endpoint.includes("/persons/1/relations")) {
        return relationsResponse();
      }

      throw new Error(`Unexpected GET endpoint: ${endpoint}`);
    });

    apiPutMock.mockResolvedValue({
      success: true,
      data: {
        relation: {},
      },
    });

    apiDeleteMock.mockResolvedValue({
      success: true,
      data: {
        relationId: 100,
      },
    });
  });

  it("renders the page and loads available families", async () => {
    render(<EditRelationPage />);

    expect(
      screen.getByRole("heading", {
        name: "Edit Relationship",
      }),
    ).toBeInTheDocument();

    expect(
      await screen.findByRole("button", {
        name: /Rao Family/,
      }),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: /Sharma Family/,
      }),
    ).toBeInTheDocument();

    expect(fetchAllFamiliesMock).toHaveBeenCalledTimes(1);
  });

  it("loads family members and retrieves the selected person's relationships", async () => {
    render(<EditRelationPage />);

    await chooseFamilyAndPerson();

    expect(fetchAllFamilyPeopleMock).toHaveBeenCalledWith(10);

    expect(apiGetMock).toHaveBeenCalledWith(
      "/persons/1/relations",
    );

    expect(screen.getByText("Meera Sharma")).toBeInTheDocument();
    expect(screen.getByText("Husband–Wife")).toBeInTheDocument();
  });

  it("opens the edit form with the existing relationship values prefilled", async () => {
    render(<EditRelationPage />);

    await openEditForm();

    expect(
      screen.getByLabelText(/Relationship Type/),
    ).toHaveValue("husband_wife");

    expect(
      screen.getByLabelText(/Related Person's Family/),
    ).toHaveValue("20");

    expect(getRelatedPersonSelect()).toHaveValue("2");

    expect(
      screen.getByPlaceholderText(
        "Explain why this relationship is being corrected",
      ),
    ).toHaveValue("");
  });

  it("updates the relationship with the selected values and correction reason", async () => {
    render(<EditRelationPage />);

    await openEditForm();

    fireEvent.change(
      screen.getByLabelText(/Relationship Type/),
      {
        target: {
          value: "father",
        },
      },
    );

    await waitFor(() => {
      expect(
        screen.getByLabelText(/Related Person's Family/),
      ).toHaveValue("10");
    });

    await waitFor(() => {
      expect(fetchAllFamilyPeopleMock).toHaveBeenCalledWith(10);
    });

    await waitFor(() => {
      expect(
        screen.getByRole("option", {
          name: "Kiran Rao",
        }),
      ).toBeInTheDocument();
    });

    fireEvent.change(getRelatedPersonSelect(), {
      target: {
        value: "3",
      },
    });

    fireEvent.change(
      screen.getByPlaceholderText(
        "Explain why this relationship is being corrected",
      ),
      {
        target: {
          value: "Correcting the recorded relationship",
        },
      },
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Save relationship",
      }),
    );

    await waitFor(() => {
      expect(apiPutMock).toHaveBeenCalledWith(
        "/relations/100",
        {
          personId: 1,
          relatedPersonId: 3,
          relationType: "Father",
          reason: "Correcting the recorded relationship",
        },
      );
    });

    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Relationship updated",
      expect.objectContaining({
        description: expect.stringContaining("Father"),
      }),
    );

    await waitFor(() => {
      expect(apiGetMock).toHaveBeenCalledTimes(2);
    });
  });

  it("rejects a correction reason shorter than five characters", async () => {
    render(<EditRelationPage />);

    await openEditForm();

    fireEvent.change(
      screen.getByPlaceholderText(
        "Explain why this relationship is being corrected",
      ),
      {
        target: {
          value: "Bad",
        },
      },
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Save relationship",
      }),
    );

    expect(apiPutMock).not.toHaveBeenCalled();

    expect(toastErrorMock).toHaveBeenCalledWith(
      "Enter a correction reason between 5 and 500 characters.",
    );
  });

  it("does not delete when the removal reason prompt is cancelled", async () => {
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue(null);
    const confirmSpy = vi.spyOn(window, "confirm");

    render(<EditRelationPage />);

    await chooseFamilyAndPerson();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete",
      }),
    );

    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(apiDeleteMock).not.toHaveBeenCalled();
  });

  it("rejects a removal reason shorter than five characters", async () => {
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue("Bad");
    const confirmSpy = vi.spyOn(window, "confirm");

    render(<EditRelationPage />);

    await chooseFamilyAndPerson();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete",
      }),
    );

    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(apiDeleteMock).not.toHaveBeenCalled();

    expect(toastErrorMock).toHaveBeenCalledWith(
      "Enter a removal reason between 5 and 500 characters.",
    );
  });

  it("does not delete when the confirmation is declined", async () => {
    vi.spyOn(window, "prompt").mockReturnValue(
      "Removing an incorrect relationship",
    );

    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);

    render(<EditRelationPage />);

    await chooseFamilyAndPerson();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete",
      }),
    );

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(apiDeleteMock).not.toHaveBeenCalled();
  });

  it("deletes the relationship with the trimmed reason and refreshes the list", async () => {
    vi.spyOn(window, "prompt").mockReturnValue(
      "  Removing an incorrect relationship  ",
    );

    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<EditRelationPage />);

    await chooseFamilyAndPerson();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete",
      }),
    );

    await waitFor(() => {
      expect(apiDeleteMock).toHaveBeenCalledWith(
        "/relations/100",
        {
          reason: "Removing an incorrect relationship",
        },
      );
    });

    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Relationship deleted",
      expect.objectContaining({
        description: expect.stringContaining("Meera Sharma"),
      }),
    );

    await waitFor(() => {
      expect(apiGetMock).toHaveBeenCalledTimes(2);
    });
  });

  it("displays an error when relationship deletion fails", async () => {
    vi.spyOn(window, "prompt").mockReturnValue(
      "Removing an incorrect relationship",
    );

    vi.spyOn(window, "confirm").mockReturnValue(true);

    apiDeleteMock.mockRejectedValue(
      new Error("Delete service unavailable"),
    );

    render(<EditRelationPage />);

    await chooseFamilyAndPerson();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete",
      }),
    );

    await waitFor(() => {
      expect(apiDeleteMock).toHaveBeenCalledWith(
        "/relations/100",
        {
          reason: "Removing an incorrect relationship",
        },
      );
    });

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Delete service unavailable",
      );
    });
  });

  it("loads and displays relationship correction history", async () => {
    apiGetMock.mockImplementation(async (endpoint: string) => {
      if (endpoint.includes("/relationship-history")) {
        return {
          success: true,
          data: {
            totalChanges: 1,
            history: [
              {
                auditId: 501,
                action: "UPDATE",
                referenceRelationId: 100,
                oldPersonId: 1,
                oldRelatedPersonId: 2,
                newPersonId: 1,
                newRelatedPersonId: 3,
                oldSnapshot: [
                  {
                    relationId: 100,
                    personId: 1,
                    relatedPersonId: 2,
                    relationType: "Husband-Wife",
                  },
                ],
                newSnapshot: [
                  {
                    relationId: 100,
                    personId: 1,
                    relatedPersonId: 3,
                    relationType: "Father",
                  },
                ],
                reason: "Correcting the recorded relationship",
                actorUserId: 7,
                actorRole: "Admin",
                actorName: "Test Admin",
                createdAt: "2026-12-09T10:00:00.000Z",
              },
            ],
          },
        };
      }

      if (endpoint.includes("/persons/1/relations")) {
        return relationsResponse();
      }

      throw new Error(`Unexpected GET endpoint: ${endpoint}`);
    });

    render(<EditRelationPage />);

    await chooseFamilyAndPerson();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Correction history",
      }),
    );

    expect(
      await screen.findByText("Relationship corrected"),
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Admin: Test Admin/),
    ).toBeInTheDocument();

    expect(
      screen.getByText("Correcting the recorded relationship"),
    ).toBeInTheDocument();

    expect(apiGetMock).toHaveBeenCalledWith(
      "/persons/1/relationship-history?limit=100",
    );
  });

  it("displays an error when correction history cannot be loaded", async () => {
    apiGetMock.mockImplementation(async (endpoint: string) => {
      if (endpoint.includes("/relationship-history")) {
        throw new Error("History service unavailable");
      }

      if (endpoint.includes("/persons/1/relations")) {
        return relationsResponse();
      }

      throw new Error(`Unexpected GET endpoint: ${endpoint}`);
    });

    render(<EditRelationPage />);

    await chooseFamilyAndPerson();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Correction history",
      }),
    );

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("History service unavailable");

    expect(toastErrorMock).toHaveBeenCalledWith(
      "History service unavailable",
    );
  });
});
