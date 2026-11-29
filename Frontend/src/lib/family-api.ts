import { api, type ApiResponse } from "@/lib/api-client";

export interface FamilyPageData<T> {
  totalFamilies: number;
  families: T[];
  pagination: {
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
}

/** Retrieves every authorized family page for existing full-list selectors. */
export async function fetchAllFamilies<T>(pageSize = 100): Promise<T[]> {
  const allFamilies: T[] = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages) {
    const response = await api.get<ApiResponse<FamilyPageData<T>>>(
      `/families?page=${page}&limit=${pageSize}`
    );

    if (
      !response.success ||
      !response.data ||
      !Array.isArray(response.data.families) ||
      !response.data.pagination
    ) {
      throw new Error(response.message || "Unable to retrieve families.");
    }

    allFamilies.push(...response.data.families);
    totalPages = response.data.pagination.totalPages;

    if (response.data.pagination.page !== page) {
      throw new Error("The server returned an unexpected family page.");
    }

    page += 1;
  }

  return allFamilies;
}