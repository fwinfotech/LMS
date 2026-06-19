Enrolled learners rate and review the courses they take, turning lived experience into social proof
and a quality signal. A course shows an aggregate star rating and a stream of written reviews; the
aggregate flows onto the catalog projection and feeds search ranking so good courses surface first.
Reviews are moderated — reportable by members, hideable/editable/deletable by staff — and an
instructor may publicly respond to a review. Only learners who are enrolled (or who have completed the
course) may review it, and a learner may leave at most one review per course.

This is a NEW module. It depends on 015 (enrollments-access) to gate who may review, and is consumed
by 014 (catalog-search) + 047 (search ranking) for the aggregate rating and by 030 (web-experience)
for the learner/instructor surfaces. It reuses the moderation pattern sketched (but not built) in 022
(discussions-messaging): report -> hide/remove, retain originals, record who acted.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As an enrolled learner, I want to give a course a star rating and an optional written
  review, so that I can share my experience and help others choose.
    Acceptance:
      - Given I am enrolled in (or have completed) a course, When I submit a 1-5 star rating with an
        optional comment, Then my review is recorded against that course, attributed to me, within my
        organization, and counts once toward the course aggregate.
      - Given I already reviewed a course, When I review it again, Then no second review is created; I
        update my existing one instead.
      - Given I am not enrolled in a course, When I attempt to review it, Then the action is refused.
- P2: As a learner browsing the catalog, I want to see each course's average rating, how many people
  rated it, and read recent reviews, so that I can judge quality before enrolling — and search should
  rank well-rated courses higher.
    Acceptance:
      - Given a course with reviews, When I view it in the catalog or search, Then I see its average
        star rating and rating count, and well-rated courses rank ahead of poorly/unrated ones (ties
        and rating broken sensibly).
- P3: As an instructor or org admin, I want reviews to be moderatable and to respond to a review, so
  that the space stays fair and I can address feedback publicly.
    Acceptance:
      - Given a review that violates policy, When a member reports it / a moderator hides it, Then the
        report is recorded, the hidden review is no longer shown to ordinary learners and stops
        counting toward the aggregate, and the original is retained for review.
      - Given a review of my course, When I post a response, Then my response appears attached to that
        review, attributed to me as the instructor.

Capabilities: star rating + optional text; one review per learner per course (upsert); enrolled/
completed gating; aggregate (average + count + distribution) projected onto the course/catalog; feeds
search ranking; report/hide/restore moderation with retained originals + audit; author edit/delete;
instructor response; recompute aggregate when reviews are added/edited/hidden/deleted.

Open questions:
- [NEEDS CLARIFICATION] eligibility: any active enrollment, or only learners who completed the course?
- [NEEDS CLARIFICATION] do hidden/reported reviews still count toward the aggregate, and is a minimum
  review count required before an aggregate is shown publicly?
- [NEEDS CLARIFICATION] may a learner who later unenrolls/refunds keep their review, and does it still
  count?
- [NEEDS CLARIFICATION] how heavily does rating weigh in search ranking relative to keyword relevance
  and recency (owned by 047)?

Dependencies: 006 (tenancy), 008 (auth/roles), 015 (enrollment + completion signal), 014/047 (catalog
projection + search ranking consume the aggregate), 016 (completion, if completed-only gating chosen),
021/033 (notify instructor of a new review — optional follow-up), 025 (audit on moderation), 030 (web).
