export interface PublishabilityInput {
  readonly title: string;
  readonly description: string;
  readonly sectionCount: number;
}

/**
 * The required-content rule for publishing (FR-006, the Art-II "no publish without content" invariant).
 * Returns the list of unmet requirements ([] = publishable). 012 extends this with per-section content
 * once lessons exist; today a course needs a title, a description, and ≥1 curriculum section.
 */
export const unmetPublishRequirements = (input: PublishabilityInput): string[] => {
  const unmet: string[] = [];
  if (input.title.trim().length === 0) unmet.push('title');
  if (input.description.trim().length === 0) unmet.push('description');
  if (input.sectionCount < 1) unmet.push('at_least_one_section');
  return unmet;
};
