-- Paragraph breaks: true when the sentence opens a new paragraph.
ALTER TABLE "Sentence" ADD COLUMN "startsParagraph" BOOLEAN NOT NULL DEFAULT false;

-- Existing articles have no breaks, so group them three sentences at a time. Counted by position,
-- because orderIndex starts at 0 in some articles and at 1 in others. A single sentence left over
-- at the end stays in the paragraph before it.
UPDATE "Sentence" AS s
SET "startsParagraph" = true
FROM (
  SELECT
    "id",
    row_number() OVER (PARTITION BY "articleId" ORDER BY "orderIndex") - 1 AS position,
    count(*) OVER (PARTITION BY "articleId") AS total
  FROM "Sentence"
) AS p
WHERE s."id" = p."id"
  AND p.position % 3 = 0
  AND (p.position = 0 OR p.position < p.total - 1);
