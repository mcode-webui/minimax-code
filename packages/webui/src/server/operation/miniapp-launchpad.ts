// The Launchpad's record read.
//
// A read only: creation runs as an ordinary Session, so this operation never
// starts one. The descriptor lives apart from the Mini App surface because a
// host can serve Mini Apps while its Launchpad capability is absent, and the
// refusal has to be that capability's own.
import type { WebuiMiniAppLaunchpadState } from "../../shared/contracts/miniapp-launchpad.js";
import { LIST_MINI_APP_LAUNCHPAD_OPERATION_NAME } from "../../shared/operation-names.js";
import { WebuiErrorCode } from "../../shared/envelope.js";
import type { WebuiOperation } from "./operation-contract.js";

/**
 * Lists the signed-in account's creation records.
 *
 * No body: the account is the server's, resolved from the runtime's auth context,
 * and a body that named one would be a client choosing whose records to read.
 */
export const listMiniAppLaunchpadOperation: WebuiOperation<undefined, WebuiMiniAppLaunchpadState> = {
  name: LIST_MINI_APP_LAUNCHPAD_OPERATION_NAME,
  validate: (body) =>
    body === undefined
      ? { ok: true, body: undefined }
      : {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: `${LIST_MINI_APP_LAUNCHPAD_OPERATION_NAME} does not accept a body`,
        },
};
