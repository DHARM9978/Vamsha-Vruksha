import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiGetMock } = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
  },
}));

import { fetchAllFamilies } from "@/lib/family-api";

const familyOne = {
  familyId: 1,
  familyName: "Family One",
};

const familyTwo = {
  familyId: 2,
  familyName: "Family Two",
};

function pageResponse(
  families: unknown[],
  page: number,
  totalPages: number,
) {
  return {
    success: true,
    data: {
      totalFamilies: families.length,
      families,
      pagination: {
        page,
        limit: 100,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    },
  };
}

describe("fetchAllFamilies", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads all families from a single page", async () => {
    apiGetMock.mockResolvedValueOnce(
      pageResponse([familyOne, familyTwo], 1, 1),
    );

    const result = await fetchAllFamilies();

    expect(result).toEqual([familyOne, familyTwo]);
    expect(apiGetMock).toHaveBeenCalledTimes(1);
    expect(apiGetMock).toHaveBeenCalledWith(
      "/families?page=1&limit=100",
    );
  });

  it("loads every page when the family list is paginated", async () => {
    apiGetMock
      .mockResolvedValueOnce(
        pageResponse([familyOne], 1, 2),
      )
      .mockResolvedValueOnce(
        pageResponse([familyTwo], 2, 2),
      );

    const result = await fetchAllFamilies();

    expect(result).toEqual([familyOne, familyTwo]);
    expect(apiGetMock).toHaveBeenCalledTimes(2);

    expect(apiGetMock).toHaveBeenNthCalledWith(
      1,
      "/families?page=1&limit=100",
    );

    expect(apiGetMock).toHaveBeenNthCalledWith(
      2,
      "/families?page=2&limit=100",
    );
  });

  it("uses the requested page size", async () => {
    apiGetMock.mockResolvedValueOnce(
      pageResponse([familyOne], 1, 1),
    );

    await fetchAllFamilies(25);

    expect(apiGetMock).toHaveBeenCalledWith(
      "/families?page=1&limit=25",
    );
  });

  it("returns an empty array when no families exist", async () => {
    apiGetMock.mockResolvedValueOnce(
      pageResponse([], 1, 1),
    );

    const result = await fetchAllFamilies();

    expect(result).toEqual([]);
    expect(apiGetMock).toHaveBeenCalledTimes(1);
  });

  it("throws the server message when the response is unsuccessful", async () => {
    apiGetMock.mockResolvedValueOnce({
      success: false,
      message: "Family access denied",
      data: null,
    });

    await expect(fetchAllFamilies()).rejects.toThrow(
      "Family access denied",
    );
  });

  it("rejects a response with an invalid family list", async () => {
    apiGetMock.mockResolvedValueOnce({
      success: true,
      data: {
        families: null,
        pagination: {
          page: 1,
          totalPages: 1,
        },
      },
    });

    await expect(fetchAllFamilies()).rejects.toThrow(
      "Unable to retrieve families.",
    );
  });

  it("rejects an unexpected page number from the server", async () => {
    apiGetMock.mockResolvedValueOnce(
      pageResponse([familyOne], 2, 2),
    );

    await expect(fetchAllFamilies()).rejects.toThrow(
      "The server returned an unexpected family page.",
    );
  });

  it("propagates an API network error", async () => {
    apiGetMock.mockRejectedValueOnce(
      new Error("Network unavailable"),
    );

    await expect(fetchAllFamilies()).rejects.toThrow(
      "Network unavailable",
    );
  });
});