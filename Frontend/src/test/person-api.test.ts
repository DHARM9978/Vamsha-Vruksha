import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiGetMock } = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
  },
}));

import { fetchAllFamilyPeople } from "@/lib/person-api";

function pageResponse(
  people: Array<{ personId: number; firstName: string }>,
  page: number,
  totalPages: number,
) {
  return {
    success: true,
    data: {
      totalMembers: people.length,
      people,
      pagination: {
        page,
        limit: 2,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    },
  };
}

describe("fetchAllFamilyPeople", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("retrieves members from a single page", async () => {
    const people = [
      { personId: 1, firstName: "Arjun" },
      { personId: 2, firstName: "Meera" },
    ];

    apiGetMock.mockResolvedValueOnce(pageResponse(people, 1, 1));

    const result = await fetchAllFamilyPeople(10, 2);

    expect(result).toEqual(people);
    expect(apiGetMock).toHaveBeenCalledTimes(1);
    expect(apiGetMock).toHaveBeenCalledWith(
      "/families/10/persons?page=1&limit=2",
    );
  });

  it("retrieves and combines all pages", async () => {
    const firstPage = [
      { personId: 1, firstName: "Arjun" },
      { personId: 2, firstName: "Meera" },
    ];
    const secondPage = [
      { personId: 3, firstName: "Ravi" },
    ];

    apiGetMock
      .mockResolvedValueOnce(pageResponse(firstPage, 1, 2))
      .mockResolvedValueOnce(pageResponse(secondPage, 2, 2));

    const result = await fetchAllFamilyPeople(10, 2);

    expect(result).toEqual([...firstPage, ...secondPage]);
    expect(apiGetMock).toHaveBeenNthCalledWith(
      1,
      "/families/10/persons?page=1&limit=2",
    );
    expect(apiGetMock).toHaveBeenNthCalledWith(
      2,
      "/families/10/persons?page=2&limit=2",
    );
  });

  it("trims a valid family ID before making the request", async () => {
    apiGetMock.mockResolvedValueOnce(pageResponse([], 1, 1));

    await fetchAllFamilyPeople("  25  ");

    expect(apiGetMock).toHaveBeenCalledWith(
      "/families/25/persons?page=1&limit=100",
    );
  });

  it("returns an empty list when the family has no members", async () => {
    apiGetMock.mockResolvedValueOnce(pageResponse([], 1, 1));

    const result = await fetchAllFamilyPeople(10);

    expect(result).toEqual([]);
  });

  it("rejects an invalid family ID without calling the API", async () => {
    await expect(fetchAllFamilyPeople("abc")).rejects.toThrow(
      "A valid family ID is required to retrieve family members.",
    );

    await expect(fetchAllFamilyPeople(0)).rejects.toThrow(
      "A valid family ID is required to retrieve family members.",
    );

    expect(apiGetMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid page size without calling the API", async () => {
    await expect(fetchAllFamilyPeople(10, 0)).rejects.toThrow(
      "Family-member page size must be between 1 and 100.",
    );

    await expect(fetchAllFamilyPeople(10, 101)).rejects.toThrow(
      "Family-member page size must be between 1 and 100.",
    );

    expect(apiGetMock).not.toHaveBeenCalled();
  });

  it("rejects an unsuccessful or malformed API response", async () => {
    apiGetMock.mockResolvedValueOnce({
      success: false,
      message: "Family members could not be loaded",
      data: null,
    });

    await expect(fetchAllFamilyPeople(10)).rejects.toThrow(
      "Family members could not be loaded",
    );

    apiGetMock.mockResolvedValueOnce({
      success: true,
      data: {
        people: "not-an-array",
        pagination: { page: 1, totalPages: 1 },
      },
    });

    await expect(fetchAllFamilyPeople(10)).rejects.toThrow(
      "Unable to retrieve family members.",
    );
  });

  it("rejects an unexpected page number and propagates network errors", async () => {
    apiGetMock.mockResolvedValueOnce(pageResponse([], 2, 2));

    await expect(fetchAllFamilyPeople(10)).rejects.toThrow(
      "The server returned an unexpected family-member page.",
    );

    apiGetMock.mockRejectedValueOnce(new Error("Network unavailable"));

    await expect(fetchAllFamilyPeople(10)).rejects.toThrow(
      "Network unavailable",
    );
  });
});