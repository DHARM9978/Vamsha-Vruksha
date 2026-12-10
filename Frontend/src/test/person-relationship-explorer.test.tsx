
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import type { FamilyTreeNodeData } from "@/components/tree/family-tree-graph";

const {
  fetchImmediateRelationshipsMock,
  fetchDirectionalPeopleMock,
} = vi.hoisted(() => ({
  fetchImmediateRelationshipsMock: vi.fn(),
  fetchDirectionalPeopleMock: vi.fn(),
}));

vi.mock("@/lib/family-tree-explorer-api", () => ({
  fetchImmediateRelationships: fetchImmediateRelationshipsMock,
  fetchDirectionalPeople: fetchDirectionalPeopleMock,
}));

import { PersonRelationshipExplorer } from "@/components/tree/person-relationship-explorer";

const selectedPerson = {
  id: "1",
  personId: 1,
  familyId: 10,
  firstName: "Arjun",
  lastName: "Rao",
  fullName: "Arjun Rao",
  gender: "Male",
  dob: null,
  originalNative: "Kasaragod",
};

const parentRelationship = {
  relationId: 101,
  personId: 1,
  relatedPersonId: 2,
  relationType: "Father",
  direction: "OUTGOING",
  relatedPerson: {
    firstName: "Ramesh",
    lastName: "Rao",
    fullName: "Ramesh Rao",
    gender: "Male",
    familyId: 10,
    dob: null,
    originalNative: "Kasaragod",
  },
};

const immediateRelationships = {
  family: {
    familyId: 10,
    familyName: "Rao Family",
    referenceId: 25,
  },
  person: {
    personId: 1,
    familyId: 10,
    firstName: "Arjun",
    lastName: "Rao",
    fullName: "Arjun Rao",
    gender: "Male",
    dob: null,
    originalNative: "Kasaragod",
  },
  groups: {
    parents: [parentRelationship],
    children: [],
    siblings: [],
    spouses: [],
    other: [],
  },
  meta: {
    totalRelationships: 1,
    scope: "family",
  },
};

function directionalResponse(
  direction: "ancestors" | "descendants" = "ancestors",
) {
  return {
    family: {
      familyId: 10,
      familyName: "Rao Family",
      referenceId: 25,
    },
    person: {
      personId: 1,
      familyId: 10,
      firstName: "Arjun",
      lastName: "Rao",
      fullName: "Arjun Rao",
      gender: "Male",
      dob: null,
      originalNative: "Kasaragod",
    },
    direction,
    people: [
      {
        personId: direction === "ancestors" ? 2 : 3,
        familyId: 10,
        firstName: direction === "ancestors" ? "Ramesh" : "Amit",
        lastName: "Rao",
        fullName:
          direction === "ancestors" ? "Ramesh Rao" : "Amit Rao",
        gender: "Male",
        dob: null,
        originalNative: "Kasaragod",
        generation: direction === "ancestors" ? 2 : 1,
      },
    ],
    relationships: [],
    meta: {
      targetPersonId: 1,
      totalPeople: 1,
      totalRelationships: 0,
      maxDepth: 10,
      maxNodes: 2000,
      deepestGeneration: 2,
      truncated: false,
      scope: "family",
    },
  };
}

type RenderExplorerOverrides = {
  familyId?: number;
  person?: typeof selectedPerson;
  onSelectPerson?: (person: FamilyTreeNodeData) => void;
  onFocusTree?: (personId: number) => Promise<void>;
};

function renderExplorer(overrides: RenderExplorerOverrides = {}) {
  const onSelectPerson =
    overrides.onSelectPerson ??
    vi.fn<(person: FamilyTreeNodeData) => void>();

  const onFocusTree =
    overrides.onFocusTree ??
    vi.fn<(personId: number) => Promise<void>>()
      .mockResolvedValue(undefined);

  const result = render(
    <PersonRelationshipExplorer
      familyId={overrides.familyId ?? 10}
      person={(overrides.person ?? selectedPerson) as never}
      onSelectPerson={onSelectPerson}
      onFocusTree={onFocusTree}
    />,
  );

  return {
    ...result,
    onSelectPerson,
    onFocusTree,
  };
}

/**
 * Retrieves a Load button by position without passing a possibly
 * undefined array element to fireEvent.
 */
function getLoadButton(index: number): HTMLElement {
  const buttons = screen.getAllByRole("button", {
    name: "Load",
  });

  const button = buttons[index];

  if (!button) {
    throw new Error(`Expected Load button at index ${index} was not rendered`);
  }

  return button;
}

describe("Person Relationship Explorer", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    fetchImmediateRelationshipsMock.mockResolvedValue(
      immediateRelationships,
    );

    fetchDirectionalPeopleMock.mockImplementation(
      async (
        _familyId: number,
        _personId: number,
        direction: "ancestors" | "descendants",
      ) => directionalResponse(direction),
    );
  });

  it("loads and displays immediate relationship groups", async () => {
    renderExplorer();

    expect(
      screen.getByText("Person exploration"),
    ).toBeInTheDocument();

    expect(
      await screen.findByRole("button", {
        name: /Ramesh Rao/,
      }),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(fetchImmediateRelationshipsMock).toHaveBeenCalledWith(
        10,
        1,
        expect.any(AbortSignal),
      );
    });

    expect(screen.getByText("Parents")).toBeInTheDocument();
    expect(screen.getByText("Children")).toBeInTheDocument();
    expect(screen.getByText("Siblings")).toBeInTheDocument();
    expect(screen.getByText("Spouses")).toBeInTheDocument();
    expect(screen.getByText("Other")).toBeInTheDocument();

    expect(
      screen.getByText("1 recorded relationships in this view"),
    ).toBeInTheDocument();
  });

  it("displays empty states for relationship groups without linked records", async () => {
    renderExplorer();

    await screen.findByRole("button", {
      name: /Ramesh Rao/,
    });

    expect(
      screen.getAllByText("No linked records"),
    ).toHaveLength(4);
  });

  it("displays an error when immediate relationships cannot be loaded", async () => {
    fetchImmediateRelationshipsMock.mockRejectedValue(
      new Error("Relationship service unavailable"),
    );

    renderExplorer();

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("Relationship service unavailable");
  });

  it("selects a related person and converts the API record into a tree node", async () => {
    const { onSelectPerson } = renderExplorer();

    fireEvent.click(
      await screen.findByRole("button", {
        name: /Ramesh Rao/,
      }),
    );

    expect(onSelectPerson).toHaveBeenCalledWith({
      id: "2",
      personId: 2,
      familyId: 10,
      firstName: "Ramesh",
      lastName: "Rao",
      fullName: "Ramesh Rao",
      gender: "Male",
      dob: null,
      originalNative: "Kasaragod",
      isSelectedFamilyMember: true,
      isTreeRoot: false,
    });
  });

  it("does not load separate relationships for a person outside the selected family", () => {
    const outsideFamilyPerson = {
      ...selectedPerson,
      familyId: 20,
      fullName: "Meera Sharma",
    };

    renderExplorer({
      person: outsideFamilyPerson,
    });

    expect(
      screen.getByText(
        /This person is displayed as a directly connected spouse/,
      ),
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("button", {
        name: "Focus tree here",
      }),
    ).not.toBeInTheDocument();

    expect(
      screen.queryByText("Immediate relationships"),
    ).not.toBeInTheDocument();

    expect(fetchImmediateRelationshipsMock).not.toHaveBeenCalled();
    expect(fetchDirectionalPeopleMock).not.toHaveBeenCalled();
  });

  it("loads and displays ancestors when the Ancestors panel is opened", async () => {
    renderExplorer();

    await screen.findByRole("button", {
      name: /Ramesh Rao/,
    });

    fireEvent.click(getLoadButton(0));

    expect(
      await screen.findByRole("button", {
        name: /Ramesh Rao Generation 2/,
      }),
    ).toBeInTheDocument();

    expect(fetchDirectionalPeopleMock).toHaveBeenCalledWith(
      10,
      1,
      "ancestors",
      expect.any(AbortSignal),
    );
  });

  it("selects an ancestor and converts it into a tree node", async () => {
    const { onSelectPerson } = renderExplorer();

    await screen.findByRole("button", {
      name: /Ramesh Rao/,
    });

    fireEvent.click(getLoadButton(0));

    fireEvent.click(
      await screen.findByRole("button", {
        name: /Ramesh Rao Generation 2/,
      }),
    );

    expect(onSelectPerson).toHaveBeenCalledWith({
      id: "2",
      personId: 2,
      familyId: 10,
      firstName: "Ramesh",
      lastName: "Rao",
      fullName: "Ramesh Rao",
      gender: "Male",
      dob: null,
      originalNative: "Kasaragod",
      isSelectedFamilyMember: true,
      isTreeRoot: false,
    });
  });

  it("loads and displays descendants when the Descendants panel is opened", async () => {
    renderExplorer();

    await screen.findByRole("button", {
      name: /Ramesh Rao/,
    });

    fireEvent.click(getLoadButton(1));

    expect(
      await screen.findByRole("button", {
        name: /Amit Rao Generation 1/,
      }),
    ).toBeInTheDocument();

    expect(fetchDirectionalPeopleMock).toHaveBeenCalledWith(
      10,
      1,
      "descendants",
      expect.any(AbortSignal),
    );
  });

  it("displays an error when ancestor loading fails", async () => {
    fetchDirectionalPeopleMock.mockRejectedValue(
      new Error("Ancestor service unavailable"),
    );

    renderExplorer();

    await screen.findByRole("button", {
      name: /Ramesh Rao/,
    });

    fireEvent.click(getLoadButton(0));

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("Ancestor service unavailable");
  });

  it("focuses the tree on the selected person", async () => {
    const { onFocusTree } = renderExplorer();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Focus tree here",
      }),
    );

    await waitFor(() => {
      expect(onFocusTree).toHaveBeenCalledWith(1);
    });
  });

  it("displays an error when focusing the tree fails", async () => {
    const onFocusTree = vi
      .fn<(personId: number) => Promise<void>>()
      .mockRejectedValue(new Error("Unable to focus selected person"));

    renderExplorer({
      onFocusTree,
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Focus tree here",
      }),
    );

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("Unable to focus selected person");
  });

  it("aborts the previous immediate relationship request when the selected person changes", async () => {
    let firstSignal: AbortSignal | undefined;

    fetchImmediateRelationshipsMock.mockImplementation(
      (
        _familyId: number,
        personId: number,
        signal: AbortSignal,
      ) => {
        if (personId === 1) {
          firstSignal = signal;
        }

        return Promise.resolve(immediateRelationships);
      },
    );

    const { rerender } = renderExplorer();

    await waitFor(() => {
      expect(fetchImmediateRelationshipsMock).toHaveBeenCalledTimes(1);
    });

    const nextPerson = {
      ...selectedPerson,
      id: "4",
      personId: 4,
      fullName: "Kiran Rao",
      firstName: "Kiran",
    };

    rerender(
      <PersonRelationshipExplorer
        familyId={10}
        person={nextPerson as never}
        onSelectPerson={vi.fn<(person: FamilyTreeNodeData) => void>()}
        onFocusTree={vi
          .fn<(personId: number) => Promise<void>>()
          .mockResolvedValue(undefined)}
      />,
    );

    await waitFor(() => {
      expect(fetchImmediateRelationshipsMock).toHaveBeenCalledTimes(2);
    });

    expect(firstSignal?.aborted).toBe(true);
  });
});
