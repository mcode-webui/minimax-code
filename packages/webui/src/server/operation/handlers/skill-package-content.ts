// Dedicated handler: the `SKILL.md` body of a published skill package.
//
// Not a binding, for the reason the workspace picker is not one: it does not
// forward to the harness port at all. A marketplace skill's body is only in its
// package, the browser cannot fetch it (CORS, and decoding an archive there is
// the wrong side of the wire), so this process performs the fetch and answers the
// one file the detail shows.
//
// The descriptor lives here rather than in a `server/operation/<area>.ts` module
// because there is exactly one operation in this area and both halves of it — the
// request shape and the handler — are policy about that same file read. Splitting
// them would add a module with one import.
//
// A refusal keeps its named code: `SkillPackageContentError` carries one, and the
// dispatcher preserves it (`SKILL_MD_MISSING`, `SKILL_MD_AMBIGUOUS`,
// `PACKAGE_TOO_LARGE`, …), so the surface can say why the body is unavailable and
// offer a retry instead of showing an empty preview.

import { WebuiErrorCode } from "../../../shared/envelope.js";
import { READ_SKILL_PACKAGE_CONTENT_OPERATION_NAME } from "../../../shared/operation-names.js";
import type {
  WebuiOperation,
  WebuiOperationRegistryEntry,
} from "../operation-contract.js";
import { readSkillPackageContent } from "../../skill-package.js";

export const readSkillPackageContentOperation: WebuiOperation<
  { readonly sourceUrl: string },
  { readonly content: string }
> = {
  name: READ_SKILL_PACKAGE_CONTENT_OPERATION_NAME,
  validate: (body) => {
    if (body === null || typeof body !== "object" || Array.isArray(body))
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "readSkillPackageContent body must be an object",
      };
    const value = body as Record<string, unknown>;
    const keys = Object.keys(value);
    if (keys.length !== 1 || keys[0] !== "sourceUrl")
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "readSkillPackageContent body must name only sourceUrl",
      };
    if (typeof value.sourceUrl !== "string" || !value.sourceUrl.trim())
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "readSkillPackageContent sourceUrl must be a non-empty string",
      };
    return { ok: true, body: { sourceUrl: value.sourceUrl.trim() } };
  },
};

export function createSkillPackageContentHandlerEntries(): ReadonlyMap<
  string,
  WebuiOperationRegistryEntry
> {
  return new Map([
    [
      readSkillPackageContentOperation.name,
      {
        operation: readSkillPackageContentOperation,
        handle: async (_context, body: { readonly sourceUrl: string }) => ({
          body: { content: await readSkillPackageContent(body) },
        }),
      } as WebuiOperationRegistryEntry,
    ],
  ]);
}
