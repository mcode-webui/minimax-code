import { WebuiErrorCode } from "../../shared/envelope.js";
import type { WebuiSpaceRequest } from "../../shared/contracts/space.js";
import { SPACE_OPERATION_NAME } from "../../shared/operation-names.js";
import type { WebuiOperation } from "./operation-contract.js";

const SPACE_ACTIONS = new Set<WebuiSpaceRequest["action"]>([
  "list",
  "search",
  "quota",
  "stat",
  "mkdir",
  "rename",
  "move",
  "favorite",
  "deletePreview",
  "deleteConfirm",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isBoundedInt(value: unknown, minimum: number, maximum: number): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

function invalid(message: string) {
  return {
    ok: false as const,
    code: WebuiErrorCode.invalidBody,
    message,
  };
}

export const spaceOperation: WebuiOperation<WebuiSpaceRequest, unknown> = {
  name: SPACE_OPERATION_NAME,
  validate: (body) => {
    if (!isRecord(body)) return invalid("space body must be an object");
    const action = body.action;
    if (typeof action !== "string" || !SPACE_ACTIONS.has(action as WebuiSpaceRequest["action"])) {
      return invalid("space action is invalid");
    }
    const allowed = new Set<string>(["action"]);
    const add = (...keys: string[]) => keys.forEach((key) => allowed.add(key));
    switch (action as WebuiSpaceRequest["action"]) {
      case "list":
        add("nodeId", "spacePath", "favoriteOnly", "offset", "limit");
        break;
      case "search":
        add("keyword", "limit");
        break;
      case "quota":
        break;
      case "stat":
      case "mkdir":
      case "deletePreview":
        add(action === "mkdir" ? "spacePath" : "nodeId");
        break;
      case "rename":
        add("nodeId", "newName");
        break;
      case "move":
        add("nodeId", "toFolder", "onConflict");
        break;
      case "favorite":
        add("nodeId", "favorited");
        break;
      case "deleteConfirm":
        add("nodeId", "confirmToken");
        break;
    }
    const unknown = Object.keys(body).find((key) => !allowed.has(key));
    if (unknown) return invalid(`space field is not valid for ${action}: ${unknown}`);

    switch (action as WebuiSpaceRequest["action"]) {
      case "list": {
        if (
          body.nodeId !== undefined &&
          !isNonEmptyString(body.nodeId)
        ) {
          return invalid("space nodeId must be a non-empty string");
        }
        if (
          body.spacePath !== undefined &&
          !isNonEmptyString(body.spacePath)
        ) {
          return invalid("space spacePath must be a non-empty string");
        }
        if (body.nodeId !== undefined && body.spacePath !== undefined) {
          return invalid("space list accepts either nodeId or spacePath");
        }
        if (body.favoriteOnly !== undefined && typeof body.favoriteOnly !== "boolean") {
          return invalid("space favoriteOnly must be a boolean");
        }
        if (body.offset !== undefined && !isBoundedInt(body.offset, 0, 1_000_000)) {
          return invalid("space offset must be a non-negative integer");
        }
        if (body.limit !== undefined && !isBoundedInt(body.limit, 1, 100)) {
          return invalid("space limit must be between 1 and 100");
        }
        if (
          body.favoriteOnly === true &&
          (body.nodeId !== undefined || body.spacePath !== undefined)
        ) {
          return invalid("favoriteOnly lists favorites across every folder");
        }
        return {
          ok: true,
          body: {
            action: "list",
            ...(body.nodeId === undefined ? {} : { nodeId: body.nodeId as string }),
            ...(body.spacePath === undefined ? {} : { spacePath: body.spacePath as string }),
            ...(body.favoriteOnly === undefined ? {} : { favoriteOnly: body.favoriteOnly }),
            ...(body.offset === undefined ? {} : { offset: body.offset as number }),
            ...(body.limit === undefined ? {} : { limit: body.limit as number }),
          },
        };
      }
      case "search": {
        if (!isNonEmptyString(body.keyword)) {
          return invalid("space keyword must be a non-empty string");
        }
        if (body.limit !== undefined && !isBoundedInt(body.limit, 1, 100)) {
          return invalid("space limit must be between 1 and 100");
        }
        return {
          ok: true,
          body: {
            action: "search",
            keyword: body.keyword as string,
            ...(body.limit === undefined ? {} : { limit: body.limit as number }),
          },
        };
      }
      case "quota":
        return { ok: true, body: { action: "quota" } };
      case "stat":
        if (!isNonEmptyString(body.nodeId)) {
          return invalid("space nodeId must be a non-empty string");
        }
        return { ok: true, body: { action: "stat", nodeId: body.nodeId as string } };
      case "mkdir":
        if (!isNonEmptyString(body.spacePath)) {
          return invalid("space spacePath must be a non-empty string");
        }
        return { ok: true, body: { action: "mkdir", spacePath: body.spacePath as string } };
      case "rename":
        if (!isNonEmptyString(body.nodeId) || !isNonEmptyString(body.newName)) {
          return invalid("space rename requires nodeId and newName");
        }
        return {
          ok: true,
          body: {
            action: "rename",
            nodeId: body.nodeId as string,
            newName: body.newName as string,
          },
        };
      case "move": {
        if (!isNonEmptyString(body.nodeId) || !isNonEmptyString(body.toFolder)) {
          return invalid("space move requires nodeId and toFolder");
        }
        if (
          body.onConflict !== undefined &&
          !["fail", "rename", "overwrite"].includes(body.onConflict as string)
        ) {
          return invalid("space onConflict is invalid");
        }
        return {
          ok: true,
          body: {
            action: "move",
            nodeId: body.nodeId as string,
            toFolder: body.toFolder as string,
            ...(body.onConflict === undefined
              ? {}
              : { onConflict: body.onConflict as "fail" | "rename" | "overwrite" }),
          },
        };
      }
      case "favorite":
        if (!isNonEmptyString(body.nodeId) || typeof body.favorited !== "boolean") {
          return invalid("space favorite requires nodeId and favorited");
        }
        return {
          ok: true,
          body: {
            action: "favorite",
            nodeId: body.nodeId as string,
            favorited: body.favorited,
          },
        };
      case "deletePreview":
        if (!isNonEmptyString(body.nodeId)) {
          return invalid("space deletePreview requires nodeId");
        }
        return {
          ok: true,
          body: { action: "deletePreview", nodeId: body.nodeId as string },
        };
      case "deleteConfirm":
        if (!isNonEmptyString(body.nodeId) || !isNonEmptyString(body.confirmToken)) {
          return invalid("space deleteConfirm requires nodeId and confirmToken");
        }
        return {
          ok: true,
          body: {
            action: "deleteConfirm",
            nodeId: body.nodeId as string,
            confirmToken: body.confirmToken as string,
          },
        };
    }
  },
};
