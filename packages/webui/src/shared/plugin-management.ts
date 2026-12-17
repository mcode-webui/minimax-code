export type WebuiPluginManagementAction =
  | "listApps"
  | "listMarketplacePlugins"
  | "getMarketplacePlugin"
  | "listInstalledPlugins"
  | "previewGithubPlugin"
  | "importGithubPlugin"
  | "installPlugin"
  | "uninstallPlugin"
  | "enablePlugin"
  | "disablePlugin"
  | "updatePlugin"
  | "submitPluginWish"
  | "submitPluginFeedback"
  | "dismissPluginRecommendation"
  | "getPluginRecommendationSettings"
  | "setPluginRecommendationSettings"
  | "refreshPlugins"
  | "listEnabledPlugins"
  | "listPluginMarketplaces"
  | "addPluginMarketplace"
  | "refreshPluginMarketplaces"
  | "setPluginMarketplaceAutoUpdate"
  | "removePluginMarketplace"
  | "listRuntimeSkills"
  | "listManageableSkills"
  | "setSkillEnabled"
  | "deleteSkill"
  | "getSkill"
  | "listSkillFiles"
  | "readSkillFile"
  | "listSkillHub"
  | "installSkill"
  | "createSkill"
  | "listMcpServers"
  | "getMcpServer"
  | "createMcpServer"
  | "updateMcpServer"
  | "deleteMcpServer"
  | "setMcpServerEnabled"
  | "testMcpServer"
  | "listMcpAuthStates"
  | "startMcpAuth"
  | "completeMcpAuth"
  | "cancelMcpAuth"
  | "clearMcpAuth"
  | "listAgents"
  | "readAgentAvatar"
  | "getAgent"
  | "createAgent"
  | "updateAgent"
  | "deleteAgent";

export interface WebuiPluginManagementRequest {
  readonly action: WebuiPluginManagementAction;
  readonly input?: Record<string, unknown>;
}

/** Feedback screenshots keep Desktop's upload contract on both sides of the wire. */
export const PLUGIN_FEEDBACK_ATTACHMENT_LIMIT = 6;
export const PLUGIN_FEEDBACK_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const PLUGIN_FEEDBACK_ATTACHMENT_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;
export const PLUGIN_FEEDBACK_ATTACHMENT_MAX_BASE64_LENGTH =
  4 * Math.ceil(PLUGIN_FEEDBACK_ATTACHMENT_MAX_BYTES / 3);
export const PLUGIN_FEEDBACK_MAX_REQUEST_BYTES =
  PLUGIN_FEEDBACK_ATTACHMENT_LIMIT * PLUGIN_FEEDBACK_ATTACHMENT_MAX_BASE64_LENGTH + 16 * 1024;

export interface WebuiPluginFeedbackAttachment {
  readonly name: string;
  readonly mime: string;
  readonly content: string;
}

export function isPluginFeedbackAttachmentMimeType(mime: string): boolean {
  return (PLUGIN_FEEDBACK_ATTACHMENT_MIME_TYPES as readonly string[]).includes(mime);
}

/** Validate one uploaded screenshot without Node-only Buffer APIs. */
export function isPluginFeedbackAttachment(
  value: unknown,
): value is WebuiPluginFeedbackAttachment {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const attachment = value as Record<string, unknown>;
  if (typeof attachment.name !== "string" || typeof attachment.mime !== "string" || typeof attachment.content !== "string") {
    return false;
  }
  const name = attachment.name;
  if (!name.trim() || name.length > 255 || /[\r\n/\\]/u.test(name)) return false;
  if (!isPluginFeedbackAttachmentMimeType(attachment.mime)) return false;
  const content = attachment.content;
  if (
    !content ||
    content.length > PLUGIN_FEEDBACK_ATTACHMENT_MAX_BASE64_LENGTH ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(content)
  ) {
    return false;
  }
  const padding = content.endsWith("==") ? 2 : content.endsWith("=") ? 1 : 0;
  const bytes = (content.length / 4) * 3 - padding;
  return bytes > 0 && bytes <= PLUGIN_FEEDBACK_ATTACHMENT_MAX_BYTES;
}

export function isPluginFeedbackAttachmentList(
  value: unknown,
): value is readonly WebuiPluginFeedbackAttachment[] {
  return (
    Array.isArray(value) &&
    value.length <= PLUGIN_FEEDBACK_ATTACHMENT_LIMIT &&
    value.every(isPluginFeedbackAttachment)
  );
}
