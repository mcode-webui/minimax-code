import type { LocalRuntimeAuthContext } from '../../infra/config/auth-context.js';

/** 账号在宿主快照中的可用状态；不包含令牌、UID 或存储路径。 */
export type ManagedAccountStatus = 'ready' | 'reauth' | 'unverified';

export interface ManagedAccountSummary {
  readonly accountRef: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
  readonly status: ManagedAccountStatus;
}

export interface ManagedAccountsSnapshot {
  /** 目录版本；切换、添加、重授权或退出时递增。 */
  readonly revision: number;
  readonly activeRef?: string;
  readonly accounts: readonly ManagedAccountSummary[];
}

/** 运行时模型来源中可由宿主解析的两类意图。 */
export type ManagedSource =
  | { readonly kind: 'follow-active' }
  | { readonly kind: 'pinned'; readonly accountRef: string };

/** 一次有效登录的不可变逻辑绑定；跨刷新、切换与重启保持不变。 */
export interface PrincipalBinding {
  readonly accountRef: string;
  readonly authorizationRevision: string;
}

/** 某个绑定对应的进程内认证能力，只应交给可信的官方请求实现。 */
export interface BoundAuth {
  readonly binding: PrincipalBinding;
  /** 同一授权轮次的同步凭据投影；失效或轮次变化后不得返回另一账号的凭据。 */
  readonly authContextGetter: () => LocalRuntimeAuthContext | undefined;
  /** 仅向该绑定所属 OAuth core 报告被拒令牌与登录轮次。 */
  readonly authContextInvalidator: (
    rejectedAccessToken?: string,
    loginEpoch?: string,
  ) => void | Promise<void>;
  /** 可选的显式释放钩子，Turn/请求结束时调用以归还租约或定时器。 */
  readonly release?: () => void | Promise<void>;
}

export interface ManagedAccountsPort {
  snapshot(): Promise<ManagedAccountsSnapshot>;
  /**
   * 校验来源与可选的目录版本，返回不可变逻辑绑定。
   * 版本冲突、账号不可用或授权失效时抛出 ManagedAccountsPortError。
   */
  bind(source: ManagedSource, expectedRevision?: number): Promise<PrincipalBinding>;
  /**
   * 复核绑定（账号存在、authorizationRevision 与底层登录轮次一致），预先取得可用凭据后
   * 返回绑定投影。无法证明同一授权时抛出 ManagedAccountsPortError，绝不回退到其他账号。
   */
  open(binding: PrincipalBinding): Promise<BoundAuth>;
}

export type ManagedAccountsErrorCode =
  | 'ACTIVE_ACCOUNT_CHANGED'
  | 'ACCOUNT_UNAVAILABLE'
  | 'IDENTITY_UNVERIFIED'
  | 'REAUTH_REQUIRED'
  | 'AUTHORIZATION_CHANGED'
  | 'MODEL_SOURCE_UNAVAILABLE';

export interface ManagedAccountsPortErrorInput {
  readonly code: ManagedAccountsErrorCode;
  readonly message: string;
  readonly accountRef?: string;
  readonly authorizationRevision?: string;
  readonly snapshot?: ManagedAccountsSnapshot;
}

/** 宿主账号目录向运行时报告的结构化领域错误。 */
export class ManagedAccountsPortError extends Error {
  override name = 'ManagedAccountsPortError';
  readonly code: ManagedAccountsErrorCode;
  readonly accountRef?: string;
  readonly authorizationRevision?: string;
  readonly snapshot?: ManagedAccountsSnapshot;

  constructor(input: ManagedAccountsPortErrorInput) {
    super(input.message);
    this.code = input.code;
    this.accountRef = input.accountRef;
    this.authorizationRevision = input.authorizationRevision;
    this.snapshot = input.snapshot;
  }
}

export const MANAGED_ACCOUNTS_ERROR_CODES: ReadonlySet<ManagedAccountsErrorCode> = new Set([
  'ACTIVE_ACCOUNT_CHANGED',
  'ACCOUNT_UNAVAILABLE',
  'IDENTITY_UNVERIFIED',
  'REAUTH_REQUIRED',
  'AUTHORIZATION_CHANGED',
  'MODEL_SOURCE_UNAVAILABLE',
]);

/** 单账号宿主使用的隐式引用；不会出现在账号列表或客户端可选账号中。 */
export const SINGLE_ACCOUNT_HOST_REF = 'host-single-account';
export const SINGLE_ACCOUNT_AUTHORIZATION_REVISION = 'host-single-authorization';
