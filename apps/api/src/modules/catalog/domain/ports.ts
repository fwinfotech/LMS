export interface CatalogCourse {
  id: string;
  slug: string;
  title: string;
  description: string;
  publishedAt: Date | null;
}

export interface CatalogPage {
  items: CatalogCourse[];
  total: number;
}

/**
 * Discovery over published content (Art. VII/XII). A Postgres adapter backs it today; a dedicated
 * search engine fed by outbox events is a documented follow-up. Only published, in-tenant courses.
 */
export interface SearchPort {
  searchCourses(
    tenantId: string,
    opts: { q?: string; page: number; limit: number },
  ): Promise<CatalogPage>;
}
