import { api, type ApiResponse } from "@/lib/api-client";

export interface ExplorerPerson {
  personId: number;
  familyId: number;
  firstName: string;
  lastName: string | null;
  fullName: string;
  gender: string;
  dob: string | null;
  originalNative: string | null;
  gotraId?: number | null;
  generation?: number;
}

export interface ImmediateRelationshipItem {
  relationId: number;
  personId: number;
  relatedPersonId: number;
  relationType: string;
  direction: "INCOMING" | "OUTGOING" | string;
  relatedPerson: {
    firstName: string;
    lastName: string | null;
    fullName?: string;
    gender: string;
    familyId: number;
    dob?: string | null;
    originalNative?: string | null;
    gotraId?: number | null;
  };
}

export interface ImmediateRelationshipGroups {
  parents: ImmediateRelationshipItem[];
  children: ImmediateRelationshipItem[];
  siblings: ImmediateRelationshipItem[];
  spouses: ImmediateRelationshipItem[];
  other: ImmediateRelationshipItem[];
}

export interface ImmediateRelationshipsData {
  family: {
    familyId: number;
    familyName: string;
    referenceId: number | string;
  };
  person: ExplorerPerson;
  groups: ImmediateRelationshipGroups;
  meta: {
    totalRelationships: number;
    scope: string;
  };
}

export interface DirectionalPeopleData {
  family: {
    familyId: number;
    familyName: string;
    referenceId: number | string;
  };
  person: ExplorerPerson;
  direction: "ancestors" | "descendants";
  people: ExplorerPerson[];
  relationships: Array<{
    relationId: number;
    parentId: number;
    childId: number;
    storedRelationType: string;
  }>;
  meta: {
    targetPersonId: number;
    totalPeople: number;
    totalRelationships: number;
    maxDepth: number;
    maxNodes: number;
    deepestGeneration: number;
    truncated: boolean;
    scope: string;
  };
}

function requireData<T>(response: ApiResponse<T>, fallback: string): T {
  if (!response.success || !response.data) {
    throw new Error(response.message || fallback);
  }
  return response.data;
}

function assertRelationshipGroups(
  groups: Partial<ImmediateRelationshipGroups> | undefined,
): asserts groups is ImmediateRelationshipGroups {
  const requiredGroups: Array<keyof ImmediateRelationshipGroups> = [
    "parents",
    "children",
    "siblings",
    "spouses",
    "other",
  ];

  if (!groups || requiredGroups.some((group) => !Array.isArray(groups[group]))) {
    throw new Error("The server returned an incomplete relationship response.");
  }
}

function assertDirectionalData(
  data: DirectionalPeopleData,
  expectedDirection: "ancestors" | "descendants",
): void {
  if (
    data.direction !== expectedDirection ||
    !data.person ||
    !Array.isArray(data.people) ||
    !Array.isArray(data.relationships) ||
    !data.meta
  ) {
    throw new Error(`The server returned an incomplete ${expectedDirection} response.`);
  }
}

export async function fetchImmediateRelationships(
  familyId: number,
  personId: number,
  signal?: AbortSignal,
): Promise<ImmediateRelationshipsData> {
  const response = await api.get<ApiResponse<ImmediateRelationshipsData>>(
    `/families/${encodeURIComponent(String(familyId))}/persons/${encodeURIComponent(String(personId))}/relationships`,
    signal ? { signal } : {},
  );
  const data = requireData(response, "Unable to load immediate relationships.");
  assertRelationshipGroups(data.groups);
  return data;
}

export async function fetchDirectionalPeople(
  familyId: number,
  personId: number,
  direction: "ancestors" | "descendants",
  signal?: AbortSignal,
): Promise<DirectionalPeopleData> {
  const response = await api.get<ApiResponse<DirectionalPeopleData>>(
    `/families/${encodeURIComponent(String(familyId))}/persons/${encodeURIComponent(String(personId))}/${direction}?maxDepth=10&maxNodes=2000`,
    signal ? { signal } : {},
  );
  const data = requireData(response, `Unable to load ${direction}.`);
  assertDirectionalData(data, direction);
  return data;
}
