// The standalone `/launchpad` page.
//
// Desktop opens Launchpad as a page of its own while the WebUI used to show
// the same creation surface only inside the Apps area. This route mounts the
// Apps composition (Launchpad creation + installed Mini Apps) without the
// workspace shell, so a bookmarked or linked `/launchpad` is a real page.

import { useState, type ReactElement } from "react";
import { WebuiConnectorAppDetailDialog } from "../../connectors/ui/ConnectorAppDetailDialog.public.js";
import { WebuiConnectorWriteHost } from "../../connectors/ui/ConnectorWriteHost.public.js";
import { WebuiPage } from "../../../ui/page.js";
import { MiniAppAppsList } from "./MiniAppAppsList.public.js";

export function MiniAppLaunchpadPage({
  embedded = false,
}: {
  /** Rendered inside the shell's main column, whose element already owns `main`. */
  readonly embedded?: boolean;
} = {}): ReactElement {
  const [connectorProvider, setConnectorProvider] = useState<string>();
  return (
    <WebuiPage
      as={embedded ? "div" : "main"}
      kind="content"
      className="webui-miniapp-launchpad-page"
      data-testid="miniapp-launchpad-page"
    >
      <header className="mb-4 flex flex-col gap-1 px-4 pt-4">
        <h1 className="text-size_20 font-weight_semibold text-text_default_primary">
          Launchpad
        </h1>
        <p className="text-size_13 text-text_default_secondary">
          从近期对话生成灵感，或用一句话创建轻应用。
        </p>
      </header>
      <div className="px-4 pb-6">
        <MiniAppAppsList onOpenConnector={setConnectorProvider} />
        <WebuiConnectorAppDetailDialog
          provider={connectorProvider}
          open={connectorProvider !== undefined}
          origin="management"
          onClose={() => setConnectorProvider(undefined)}
        />
        <WebuiConnectorWriteHost />
      </div>
    </WebuiPage>
  );
}
