export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function buildPagination(total: number, page: number, limit: number): Pagination {
  const safeLimit = Math.max(1, limit);
  const safePage = Math.max(1, page);
  return {
    page: safePage,
    limit: safeLimit,
    total,
    totalPages: Math.max(1, Math.ceil(total / safeLimit)),
  };
}

export function paginate<T>(items: T[], page: number, limit: number): { items: T[]; pagination: Pagination } {
  const pagination = buildPagination(items.length, page, limit);
  const start = (pagination.page - 1) * pagination.limit;
  return {
    items: items.slice(start, start + pagination.limit),
    pagination,
  };
}
