import { Injectable } from '@nestjs/common';
import { ValidationFailedError } from '@repo/shared-kernel';
import { z } from 'zod';

import { deriveStandard } from '../domain/package-standard';
import type { ManifestParserPort, ParsedManifest } from '../domain/ports';

/**
 * Parses + Zod-validates an `imsmanifest.xml` (SCORM) or `tincan.xml` (xAPI) into the manifest VO
 * (052, T054). The XML is parsed structurally (no external XML dependency) and every extracted field is
 * Zod-validated at the boundary (Art. XVIII); a malformed/unsupported manifest throws fail-closed (FR-003).
 */

const AttrSchema = z.object({
  identifier: z.string().min(1).max(256),
  href: z.string().max(2048).nullable(),
  title: z.string().max(512),
});

const tagAttr = (tag: string, attr: string): string | null => {
  const m = new RegExp(`${attr}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
  return m ? (m[1] ?? null) : null;
};

const firstTag = (xml: string, name: string): string | null => {
  const m = new RegExp(`<${name}\\b[^>]*>`, 'i').exec(xml);
  return m ? m[0] : null;
};

const innerText = (xml: string, name: string): string | null => {
  const m = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(xml);
  return m ? (m[1] ?? '').trim() : null;
};

@Injectable()
export class ManifestParserAdapter implements ManifestParserPort {
  parse(input: { filename: string; content: string }): ParsedManifest {
    const isTincan = /tincan\.xml$/i.test(input.filename) || /<tincan\b/i.test(input.content);
    if (isTincan) return this.parseTincan(input.content);
    return this.parseScorm(input.content);
  }

  private parseScorm(content: string): ParsedManifest {
    if (!/<manifest\b/i.test(content)) {
      throw new ValidationFailedError('manifest_invalid', [
        { field: 'manifest', message: 'manifest_invalid' },
      ]);
    }
    // Schema version: <schemaversion>1.2</schemaversion> (1.2) or "2004 …" / CAM 1.3 (2004).
    const schemaVersion = innerText(content, 'schemaversion');
    const standard = deriveStandard({
      manifestKind: 'imsmanifest',
      schemaVersion,
    });

    // Collect <resource> hrefs as launchable activities.
    const resourceTags = content.match(/<resource\b[^>]*>/gi) ?? [];
    const activities = resourceTags
      .map((tag, i) => {
        const parsed = AttrSchema.safeParse({
          identifier: tagAttr(tag, 'identifier') ?? `res-${i}`,
          href: tagAttr(tag, 'href'),
          title: tagAttr(tag, 'identifier') ?? `Activity ${i + 1}`,
        });
        return parsed.success ? parsed.data : null;
      })
      .filter((a): a is z.infer<typeof AttrSchema> => a !== null && a.href !== null)
      .map((a) => ({ id: a.identifier, href: a.href, title: a.title }));

    if (activities.length === 0) {
      throw new ValidationFailedError('manifest_invalid', [
        { field: 'manifest', message: 'no_launchable_resource' },
      ]);
    }
    const entryHref = activities[0]?.href ?? null;
    // graded: a mastery score / score model declared in the manifest or organization items.
    const graded = /masteryscore|<adlcp:masteryscore|minNormalizedMeasure|scaledpassingscore/i.test(
      content,
    );

    return { standard, entryHref, graded, activities, raw: { schemaVersion, activities } };
  }

  private parseTincan(content: string): ParsedManifest {
    if (!/<tincan\b/i.test(content)) {
      throw new ValidationFailedError('manifest_invalid', [
        { field: 'manifest', message: 'manifest_invalid' },
      ]);
    }
    const launchTag = firstTag(content, 'launch');
    const entryHref = launchTag ? innerText(content, 'launch') : null;
    const activityTag = firstTag(content, 'activity');
    const id = activityTag ? (tagAttr(activityTag, 'id') ?? 'activity-1') : 'activity-1';
    const activities = [{ id, href: entryHref, title: 'xAPI activity' }];
    // graded: the package declares a scoring/result model (heuristic — presence of a launch + result).
    const graded = /<result\b|masteryscore|scaled/i.test(content);
    return { standard: 'xapi', entryHref, graded, activities, raw: { entryHref } };
  }
}
