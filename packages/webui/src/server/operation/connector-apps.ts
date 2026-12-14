import { WebuiErrorCode } from "../../shared/envelope.js";
import { CONNECTOR_APPS_OPERATION_NAME } from "../../shared/operation-names.js";
import type {
  WebuiConnectorAppsAction,
  WebuiConnectorAppsRequest,
} from "../../shared/connector-apps.js";
import type { WebuiOperation } from "./operation-contract.js";

// The shape of one read. `provider` names the Connector application every read
// except the list addresses; `keyword` is the list's server-side filter, kept
// in the runtime so the page does not re-implement matching.
const ACTIONS = new Set<WebuiConnectorAppsAction>([
  "listConnected",
  "getDetail",
  "getStatus",
  "listTools",
]);

type FieldKind = "string" | "boolean";
interface InputShape {
  readonly required?: Readonly<Record<string, FieldKind>>;
  readonly optional?: Readonly<Record<string, FieldKind>>;
}

const INPUT_SHAPES: Readonly<Record<WebuiConnectorAppsAction, InputShape>> = {
  listConnected: { optional: { keyword: "string" } },
  getDetail: { required: { provider: "string" } },
  getStatus: { required: { provider: "string" } },
  listTools: {
    required: { provider: "string" },
    optional: { includeDisabled: "boolean" },
  },
};

/**
 * The read-only Connector application operation.
 *
 * Its actions are exactly the reads: a write would have to name the OAuth
 * completion surface and origin the cloud accepts, and those are not closed, so
 * the operation refuses every other action instead of silently accepting one.
 */
export const connectorAppsOperation: WebuiOperation<
  WebuiConnectorAppsRequest,
  unknown
> = {
  name: CONNECTOR_APPS_OPERATION_NAME,
  validate: (body) => {
    if (body === null || typeof body !== "object" || Array.isArray(body))
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "connectorApps body must be an object",
      };
    const value = body as Record<string, unknown>;
    if (
      typeof value.action !== "string" ||
      !ACTIONS.has(value.action as WebuiConnectorAppsAction)
    )
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "connectorApps action is invalid",
      };
    if (
      value.input !== undefined &&
      (value.input === null ||
        typeof value.input !== "object" ||
        Array.isArray(value.input))
    )
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "connectorApps input must be an object",
      };
    const action = value.action as WebuiConnectorAppsAction;
    const input = (value.input ?? {}) as Record<string, unknown>;
    const shape = INPUT_SHAPES[action];
    const allowed: Record<string, FieldKind> = {
      ...shape.required,
      ...shape.optional,
    };
    const invalidField = Object.entries(input).find(([key, field]) => {
      const kind = allowed[key];
      return kind === undefined || typeof field !== kind;
    });
    const missingField = Object.entries(shape.required ?? {}).find(
      ([key, kind]) =>
        !(key in input) ||
        typeof input[key] !== kind ||
        (kind === "string" && !(input[key] as string).trim()),
    );
    if (invalidField || missingField)
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: `connectorApps input is invalid for ${action}`,
      };
    return { ok: true, body: { action, ...(value.input ? { input } : {}) } };
  },
};
