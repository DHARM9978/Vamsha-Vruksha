import type { PropsWithChildren } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  apiGetMock,
  apiPutMock,
  apiPatchMock,
  apiDeleteMock,
  fetchAllFamiliesMock,
  fetchAllFamilyPeopleMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
  apiPutMock: vi.fn(),
  apiPatchMock: vi.fn(),
  apiDeleteMock: vi.fn(),
  fetchAllFamiliesMock: vi.fn(),
  fetchAllFamilyPeopleMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
    put: apiPutMock,
    patch: apiPatchMock,
    delete: apiDeleteMock,
  },
}));

vi.mock("@/lib/family-api", () => ({
  fetchAllFamilies: fetchAllFamiliesMock,
}));

vi.mock("@/lib/person-api", () => ({
  fetchAllFamilyPeople: fetchAllFamilyPeopleMock,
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

vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({
    open,
    children,
  }: PropsWithChildren<{ open: boolean }>) =>
    open ? <div role="alertdialog">{children}</div> : null,
  AlertDialogContent: ({ children }: PropsWithChildren) => <div>{children}</div>,
  AlertDialogHeader: ({ children }: PropsWithChildren) => <div>{children}</div>,
  AlertDialogFooter: ({ children }: PropsWithChildren) => <div>{children}</div>,
  AlertDialogTitle: ({ children }: PropsWithChildren) => <h2>{children}</h2>,
  AlertDialogDescription: ({ children }: PropsWithChildren) => <p>{children}</p>,
  AlertDialogCancel: ({
    children,
    disabled,
  }: PropsWithChildren<{ disabled?: boolean }>) => (
    <button type="button" disabled={disabled}>{children}</button>
  ),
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

vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: () => <div data-testid="skeleton" />,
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
    const fields = [
      "firstName",
      "lastName",
      "fatherName",
      "motherName",
      "dob",
      "phone",
      "mobile",
      "email",
      "originalNative",
      "currentAddress",
    ];

    return (
      <div>
        {fields.map((name) => (
          <div key={name}>
            <label htmlFor={`${idPrefix}-${name}`}>{name}</label>
            <input
              id={`${idPrefix}-${name}`}
              aria-label={name}
              {...register(name)}
            />
            {errors[name]?.message && <p>{errors[name]?.message}</p>}
          </div>
        ))}

        <label htmlFor={`${idPrefix}-gender`}>gender</label>
        <select
          id={`${idPrefix}-gender`}
          aria-label="gender"
          {...register("gender")}
        >
          <option value="male">Male</option>
          <option value="female">Female</option>
        </select>
      </div>
    );
  },

  CulturalFields: ({
    value,
    onChange,
    options,
  }: {
    value: Record<string, string>;
    onChange: (patch: Record<string, string>) => void;
    options: Record<string, Array<{ value: string; label: string }>>;
    idPrefix?: string;
  }) => (
    <div>
      <label htmlFor="ep-gotra">Gotra</label>
      <select
        id="ep-gotra"
        aria-label="Gotra"
        value={value["gotra"] ?? ""}
        onChange={(event) => onChange({ gotra: event.target.value })}
      >
        <option value="">Select Gotra</option>
        {(options["gotra"] ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  ),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
}));

import { EditPersonPage } from "@/pages/people/edit-person";

const family = {
  familyId: 10,
  familyName: "Rao Family",
  referenceId: 25,
  nativePlace: "Kasaragod",
};

const member = {
  personId: 20,
  familyId: 10,
  firstName: "Arjun",
  lastName: "Rao",
  gender: "Male",
};

const personDetails = {
  personId: 20,
  familyId: 10,
  firstName: "Arjun",
  lastName: "Rao",
  fatherName: "Ramesh",
  motherName: "Lakshmi",
  gender: "Male",
  dob: "1990-05-12T00:00:00.000Z",
  phoneNumber: "123456",
  mobileNumber: "9876543210",
  email: "ARJUN@EXAMPLE.COM",
  originalNative: "Kasaragod",
  currentAddress: "Bengaluru",
  gotraId: 7,
  sutraId: 8,
  panchangSudhiId: 9,
  vamshaId: 10,
  maneDevruId: 11,
  kulaDevathaId: 12,
  poojaVrukshaId: 13,
};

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

async function selectFamilyAndPerson() {
  fireEvent.click(
    await screen.findByRole("button", { name: /Rao Family/ }),
  );

  await waitFor(() => {
    expect(fetchAllFamilyPeopleMock).toHaveBeenCalledWith(10);
  });

  fireEvent.click(
    await screen.findByRole("button", { name: /Arjun Rao/ }),
  );

  await screen.findByLabelText("firstName");
}

function fillUpdatedName() {
  fireEvent.change(screen.getByLabelText("firstName"), {
    target: { value: "Arjun Updated" },
  });
}

describe("Edit Person Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    fetchAllFamiliesMock.mockResolvedValue([family]);
    fetchAllFamilyPeopleMock.mockResolvedValue([member]);

    apiGetMock.mockImplementation((url: string) => {
      if (url === "/persons/20") {
        return Promise.resolve({
          success: true,
          data: { person: personDetails },
        });
      }

      return Promise.resolve(masterResponse());
    });

    apiPutMock.mockResolvedValue({ success: true, data: {} });
    apiPatchMock.mockResolvedValue({ success: true, data: {} });
    apiDeleteMock.mockResolvedValue({
      success: true,
      message: "Person deleted successfully",
      data: {
        personId: 20,
        familyId: 10,
        deletedRelationshipRows: 2,
        deletedRelationshipPairs: 1,
        revokedUserCount: 0,
      },
    });
  });

  it("renders the page and loads families and all seven heritage master lists", async () => {
    render(<EditPersonPage />);

    expect(
      screen.getByRole("heading", { name: "Edit Person" }),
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

  it("loads family members and prepopulates the selected person's details", async () => {
    render(<EditPersonPage />);

    await selectFamilyAndPerson();

    expect(apiGetMock).toHaveBeenCalledWith("/persons/20");

    expect(screen.getByLabelText("firstName")).toHaveValue("Arjun");
    expect(screen.getByLabelText("lastName")).toHaveValue("Rao");
    expect(screen.getByLabelText("fatherName")).toHaveValue("Ramesh");
    expect(screen.getByLabelText("motherName")).toHaveValue("Lakshmi");
    expect(screen.getByLabelText("gender")).toHaveValue("male");
    expect(screen.getByLabelText("dob")).toHaveValue("1990-05-12");
    expect(screen.getByLabelText("mobile")).toHaveValue("9876543210");
    expect(screen.getByLabelText("email")).toHaveValue("arjun@example.com");
    expect(screen.getByLabelText("Gotra")).toHaveValue("7");
  });

  it("updates person details with normalized values and heritage IDs", async () => {
    render(<EditPersonPage />);

    await selectFamilyAndPerson();
    fillUpdatedName();

    fireEvent.change(screen.getByLabelText("email"), {
      target: { value: "UPDATED@EXAMPLE.COM" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(apiPutMock).toHaveBeenCalledTimes(1);
    });

    expect(apiPutMock).toHaveBeenCalledWith(
      "/persons/20",
      expect.objectContaining({
        firstName: "Arjun Updated",
        gender: "Male",
        email: "updated@example.com",
        phoneNumber: "123456",
        mobileNumber: "9876543210",
        gotraId: 7,
        sutraId: 8,
        panchangSudhiId: 9,
        vamshaId: 10,
        maneDevruId: 11,
        kulaDevathaId: 12,
        poojaVrukshaId: 13,
      }),
    );

    expect(apiPatchMock).not.toHaveBeenCalled();

    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Person updated",
      expect.objectContaining({
        description: "Arjun Updated Rao saved successfully.",
      }),
    );
  });

  it("blocks an invalid mobile number before submitting", async () => {
    render(<EditPersonPage />);

    await selectFamilyAndPerson();

    fireEvent.change(screen.getByLabelText("mobile"), {
      target: { value: "12345" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(apiPutMock).not.toHaveBeenCalled();
    });
  });

  it("requires a correction reason before changing gender", async () => {
    render(<EditPersonPage />);

    await selectFamilyAndPerson();

    fireEvent.change(screen.getByLabelText("gender"), {
      target: { value: "female" },
    });

    expect(
      await screen.findByRole("heading", {
        name: "Admin gender correction",
      }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Reason for correction"), {
      target: { value: "No" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Enter a correction reason of at least 5 characters before changing gender.",
      );
    });

    expect(apiPutMock).not.toHaveBeenCalled();
    expect(apiPatchMock).not.toHaveBeenCalled();
  });

  it("saves profile details and then submits an authorized gender correction", async () => {
    render(<EditPersonPage />);

    await selectFamilyAndPerson();

    fireEvent.change(screen.getByLabelText("gender"), {
      target: { value: "female" },
    });

    fireEvent.change(screen.getByLabelText("Reason for correction"), {
      target: { value: "Correcting an entry error" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(apiPutMock).toHaveBeenCalledTimes(1);
      expect(apiPatchMock).toHaveBeenCalledTimes(1);
    });

    expect(apiPutMock).toHaveBeenCalledWith(
      "/persons/20",
      expect.objectContaining({ gender: "Male" }),
    );

    expect(apiPatchMock).toHaveBeenCalledWith(
      "/persons/20/gender-correction",
      {
        gender: "Female",
        reason: "Correcting an entry error",
      },
    );

    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Person and gender correction saved",
      expect.objectContaining({
        description: expect.stringContaining("Relationship labels were recalculated"),
      }),
    );
  });

  it("shows an error when person details cannot be loaded", async () => {
    apiGetMock.mockImplementation((url: string) => {
      if (url === "/persons/20") {
        return Promise.reject(new Error("Person details unavailable"));
      }

      return Promise.resolve(masterResponse());
    });

    render(<EditPersonPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: /Rao Family/ }),
    );

    await waitFor(() => {
      expect(fetchAllFamilyPeopleMock).toHaveBeenCalledWith(10);
    });

    fireEvent.click(
      await screen.findByRole("button", { name: /Arjun Rao/ }),
    );

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Person details unavailable",
      );
    });

    expect(screen.queryByLabelText("firstName")).not.toBeInTheDocument();
  });

  it("requires a deletion reason and does not call the API for a short reason", async () => {
    render(<EditPersonPage />);
    await selectFamilyAndPerson();

    fireEvent.click(screen.getByRole("button", { name: "Delete Person" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Reason for deletion"), {
      target: { value: "No" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Enter a deletion reason between 5 and 500 characters.",
      );
    });
    expect(apiDeleteMock).not.toHaveBeenCalled();
  });

  it("deletes the selected person with a reason and refreshes the family members", async () => {
    fetchAllFamilyPeopleMock
      .mockResolvedValueOnce([member])
      .mockResolvedValueOnce([]);

    render(<EditPersonPage />);
    await selectFamilyAndPerson();

    fireEvent.click(screen.getByRole("button", { name: "Delete Person" }));
    fireEvent.change(screen.getByLabelText("Reason for deletion"), {
      target: { value: "Duplicate person record" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));

    await waitFor(() => {
      expect(apiDeleteMock).toHaveBeenCalledWith(
        "/persons/20",
        { reason: "Duplicate person record" },
      );
    });

    await waitFor(() => {
      expect(fetchAllFamilyPeopleMock).toHaveBeenCalledTimes(2);
      expect(toastSuccessMock).toHaveBeenCalledWith(
        "Person deleted successfully",
        expect.objectContaining({
          description: expect.stringContaining("Arjun Rao was deleted"),
        }),
      );
    });

    expect(screen.queryByLabelText("firstName")).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("displays the backend deletion restriction without clearing the selection", async () => {
    apiDeleteMock.mockRejectedValue(
      new Error("This person is the assigned family head."),
    );

    render(<EditPersonPage />);
    await selectFamilyAndPerson();

    fireEvent.click(screen.getByRole("button", { name: "Delete Person" }));
    fireEvent.change(screen.getByLabelText("Reason for deletion"), {
      target: { value: "Test deletion request" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "This person is the assigned family head.",
      );
    });

    expect(screen.getByLabelText("firstName")).toHaveValue("Arjun");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("shows an error when the person update request fails", async () => {
    apiPutMock.mockRejectedValue(new Error("Update failed"));

    render(<EditPersonPage />);

    await selectFamilyAndPerson();
    fillUpdatedName();

    fireEvent.click(
      screen.getByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith("Update failed");
    });
  });
});
