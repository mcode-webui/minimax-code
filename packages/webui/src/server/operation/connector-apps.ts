import { WebuiErrorCode } from "../../shared/envelope.js";
import { CONNECTOR_APPS_OPERATION_NAME } from "../../shared/operation-names.js";
import type {
  WebuiConnectorAppsAction,
  WebuiConnectorAppsRequest,
} from "../../shared/connector-apps.js";
import type { WebuiOperation } from "./operation-contract.js";

// The shape of one action. `provider` names the Connector application every
// action except the list addresses; `keyword` is the list's server-side filter,
// kept in the runtime so the page does not re-implement matching. The OAuth
// completion URL is never part of the request: the runtime builds it from its
// own console base, and the browser names only origin/plugin context.
const ACTIONS = new Set<WebuiConnectorAppsAction>([
  "listConnected",
  "getDetail",
  "getStatus",
  "listTools",
  "connect",
  "connectWithCredentials",
  "disconnect",
]);

type FieldKind = "string" | "boolean" | "array";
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
  connect: {
    required: {
      provider: "string",
      origin: "string",
      appDisplayName: "string",
      clientRequestId: "string",
    },
    optional: { pluginName: "string", pluginDisplayName: "string" },
  },
  connectWithCredentials: {
    required: { provider: "string", clientRequestId: "string", credentials: "array" },
  },
  disconnect: { required: { provider: "string" } },
};

const CLIENT_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/u;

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
    const matches = (field: unknown, kind: FieldKind): boolean =>
      kind === "array" ? Array.isArray(field) : typeof field === kind;
    const invalidField = Object.entries(input).find(([key, field]) => {
      const kind = allowed[key];
      return kind === undefined || !matches(field, kind);
    });
    const missingField = Object.entries(shape.required ?? {}).find(
      ([key, kind]) =>
        !(key in input) ||
        !matches(input[key], kind) ||
        (kind === "string" && !(input[key] as string).trim()),
    );
    if (invalidField || missingField)
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: `connectorApps input is invalid for ${action}`,
      };
    if (action === "connect") {
      if (input.origin !== "management" && input.origin !== "plugin")
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: "connectorApps origin is invalid",
        };
      if (input.origin === "plugin" && typeof input.pluginName !== "string")
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: "connectorApps plugin origin needs pluginName",
        };
      if (!CLIENT_REQUEST_ID.test(input.clientRequestId as string))
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: "connectorApps clientRequestId is invalid",
        };
    }
    if (action === "connectWithCredentials") {
      if (!CLIENT_REQUEST_ID.test(input.clientRequestId as string))
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: "connectorApps clientRequestId is invalid",
        };
      const credentials = input.credentials as unknown[];
      if (credentials.length === 0)
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: "connectorApps credentials must not be empty",
        };
      for (const entry of credentials) {
        if (
          entry === null ||
          typeof entry !== "object" ||
          Array.isArray(entry) ||
          typeof (entry as Record<string, unknown>).name !== "string" ||
          !((entry as Record<string, unknown>).name as string).trim() ||
          typeof (entry as Record<string, unknown>).value !== "string"
        )
          return {
            ok: false,
            code: WebuiErrorCode.invalidBody,
            message: "connectorApps credential entry is invalid",
          };
      }
    }
    return { ok: true, body: { action, ...(value.input ? { input } : {}) } };
  },
};
