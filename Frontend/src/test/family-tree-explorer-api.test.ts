
import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiGetMock } = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
  },
}));

import {
  fetchDirectionalPeople,
  fetchImmediateRelationships,
} from "@/lib/family-tree-explorer-api";

const person = {
  personId: 25,
  familyId: 10,
  firstName: "Arjun",
  lastName: "Rao",
  fullName: "Arjun Rao",
  gender: "Male",
  dob: null,
  originalNative: "Kasaragod",
};

const family = {
  familyId: 10,
  familyName: "Rao Family",
  referenceId: 25,
};

const immediateRelationships = {
  family,
  person,
  groups: {
    parents: [],
    children: [],
    siblings: [],
    spouses: [],
    other: [],
  },
  meta: {
    totalRelationships: 0,
    scope: "family",
  },
};

function directionalResponse(
  direction: "ancestors" | "descendants" = "ancestors",
) {
  return {
    family,
    person,
    direction,
    people: [],
    relationships: [],
    meta: {
      targetPersonId: 25,
      totalPeople: 0,
      totalRelationships: 0,
      maxDepth: 10,
      maxNodes: 2000,
      deepestGeneration: 0,
      truncated: false,
      scope: "family",
    },
  };
}

describe("Family Tree Explorer API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("fetchImmediateRelationships", () => {
    it("loads immediate relationships using the correct endpoint", async () => {
      apiGetMock.mockResolvedValue({
        success: true,
        data: immediateRelationships,
      });

      const result = await fetchImmediateRelationships(10, 25);

      expect(apiGetMock).toHaveBeenCalledWith(
        "/families/10/persons/25/relationships",
        {},
      );

      expect(result).toEqual(immediateRelationships);
    });

    it("forwards an AbortSignal when provided", async () => {
      const controller = new AbortController();

      apiGetMock.mockResolvedValue({
        success: true,
        data: immediateRelationships,
      });

      await fetchImmediateRelationships(10, 25, controller.signal);

      expect(apiGetMock).toHaveBeenCalledWith(
        "/families/10/persons/25/relationships",
        {
          signal: controller.signal,
        },
      );
    });

    it("throws the server message when the API request is unsuccessful", async () => {
      apiGetMock.mockResolvedValue({
        success: false,
        message: "Relationship access denied",
      });

      await expect(
        fetchImmediateRelationships(10, 25),
      ).rejects.toThrow("Relationship access denied");
    });

    it("uses the fallback message when the API returns no data or message", async () => {
      apiGetMock.mockResolvedValue({
        success: false,
      });

      await expect(
        fetchImmediateRelationships(10, 25),
      ).rejects.toThrow("Unable to load immediate relationships.");
    });

    it("rejects an incomplete relationship groups response", async () => {
      apiGetMock.mockResolvedValue({
        success: true,
        data: {
          ...immediateRelationships,
          groups: {
            parents: [],
            children: [],
            siblings: [],
            spouses: [],
          },
        },
      });

      await expect(
        fetchImmediateRelationships(10, 25),
      ).rejects.toThrow(
        "The server returned an incomplete relationship response.",
      );
    });
  });

  describe("fetchDirectionalPeople", () => {
    it("loads ancestors using the correct endpoint and query parameters", async () => {
      const data = directionalResponse("ancestors");

      apiGetMock.mockResolvedValue({
        success: true,
        data,
      });

      const result = await fetchDirectionalPeople(
        10,
        25,
        "ancestors",
      );

      expect(apiGetMock).toHaveBeenCalledWith(
        "/families/10/persons/25/ancestors?maxDepth=10&maxNodes=2000",
        {},
      );

      expect(result).toEqual(data);
    });

    it("loads descendants using the correct endpoint", async () => {
      const data = directionalResponse("descendants");

      apiGetMock.mockResolvedValue({
        success: true,
        data,
      });

      const result = await fetchDirectionalPeople(
        10,
        25,
        "descendants",
      );

      expect(apiGetMock).toHaveBeenCalledWith(
        "/families/10/persons/25/descendants?maxDepth=10&maxNodes=2000",
        {},
      );

      expect(result).toEqual(data);
    });

    it("forwards an AbortSignal when provided", async () => {
      const controller = new AbortController();

      apiGetMock.mockResolvedValue({
        success: true,
        data: directionalResponse(),
      });

      await fetchDirectionalPeople(
        10,
        25,
        "ancestors",
        controller.signal,
      );

      expect(apiGetMock).toHaveBeenCalledWith(
        "/families/10/persons/25/ancestors?maxDepth=10&maxNodes=2000",
        {
          signal: controller.signal,
        },
      );
    });

    it("throws an error when the returned direction does not match the request", async () => {
      apiGetMock.mockResolvedValue({
        success: true,
        data: directionalResponse("descendants"),
      });

      await expect(
        fetchDirectionalPeople(10, 25, "ancestors"),
      ).rejects.toThrow(
        "The server returned an incomplete ancestors response.",
      );
    });

    it("rejects an incomplete directional response", async () => {
      apiGetMock.mockResolvedValue({
        success: true,
        data: {
          family,
          person,
          direction: "ancestors",
          people: [],
          meta: {
            totalPeople: 0,
          },
        },
      });

      await expect(
        fetchDirectionalPeople(10, 25, "ancestors"),
      ).rejects.toThrow(
        "The server returned an incomplete ancestors response.",
      );
    });
  });
});
