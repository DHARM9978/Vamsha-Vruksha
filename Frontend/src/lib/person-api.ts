import { api, type ApiResponse } from "@/lib/api-client";

export interface FamilyPeoplePageData<T> {
  totalMembers: number;
  people: T[];
  pagination: {
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
}

/**
 * Retrieves every authorized member page for an existing full-list selector.
 * Each HTTP response remains bounded by pageSize; authorization is enforced
 * by the backend for the supplied family ID.
 */
export async function fetchAllFamilyPeople<T>(
  familyId: number | string,
  pageSize = 100,
): Promise<T[]> {
  const normalizedFamilyId = String(familyId).trim();
  if (!/^\d+$/.test(normalizedFamilyId) || Number(normalizedFamilyId) < 1) {
    throw new Error("A valid family ID is required to retrieve family members.");
  }

  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new Error("Family-member page size must be between 1 and 100.");
  }

  const allPeople: T[] = [];
  const encodedFamilyId = encodeURIComponent(normalizedFamilyId);
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages) {
    const response = await api.get<ApiResponse<FamilyPeoplePageData<T>>>(
      `/families/${encodedFamilyId}/persons?page=${page}&limit=${pageSize}`,
    );

    const pageData = response.data;
    if (
      !response.success ||
      !pageData ||
      !Array.isArray(pageData.people) ||
      !pageData.pagination ||
      !Number.isSafeInteger(pageData.pagination.page) ||
      !Number.isSafeInteger(pageData.pagination.totalPages) ||
      pageData.pagination.totalPages < 0
    ) {
      throw new Error(response.message || "Unable to retrieve family members.");
    }

    if (pageData.pagination.page !== page) {
      throw new Error("The server returned an unexpected family-member page.");
    }

    allPeople.push(...pageData.people);
    totalPages = pageData.pagination.totalPages;
    page += 1;
  }

  return allPeople;
}