import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * 控制面与节点入口网关之间的请求签名。
 *
 * 网关本身没有会话，只能凭 `x-platform-user`/`x-platform-roles` 判断是谁在访问已发布应用。
 * 8081 在节点网络上默认开放，因此任何能连到网关的一方都能伪造这两个头，
 * 绕过控制面已经做过的登录、项目成员与授权校验。签名让网关只接受控制面签发的身份。
 *
 * 节点侧密钥是安装脚本下发的 `PLATFORM_GATEWAY_SECRET`（见 `nodes.ts` 的 prepareNodeInstall）。
 */

export const ENTRY_TIMESTAMP_HEADER = "x-platform-entry-timestamp";
export const ENTRY_SIGNATURE_HEADER = "x-platform-entry-signature";

/** 允许的时钟偏差；超出即视为重放。 */
export const ENTRY_SIGNATURE_WINDOW_SECONDS = 60;

function payload(input: {
  timestamp: string;
  method: string;
  path: string;
  user: string;
  roles: string;
}): string {
  return `platform-entry-v1\n${input.timestamp}\n${input.method.toUpperCase()}\n${input.path}\n${input.user}\n${input.roles}`;
}

/** 节点与代理只跑 JavaScript，安装脚本里内联同一套 HMAC，因此签名输入必须保持原始字符串。 */
export function entrySignatureHeaders(
  secret: string,
  input: { method: string; path: string; user: string; roles: string; now?: number },
): Record<string, string> {
  const timestamp = String(Math.floor((input.now ?? Date.now()) / 1000));
  return {
    [ENTRY_TIMESTAMP_HEADER]: timestamp,
    [ENTRY_SIGNATURE_HEADER]: signEntryRequest(secret, {
      timestamp,
      method: input.method,
      path: input.path,
      user: input.user,
      roles: input.roles,
    }),
  };
}

export function signEntryRequest(
  secret: string,
  input: { timestamp: string; method: string; path: string; user: string; roles: string },
): string {
  return createHmac("sha256", secret).update(payload(input)).digest("hex");
}

export function verifyEntryRequest(
  secret: string,
  input: { timestamp: string; signature: string; method: string; path: string; user: string; roles: string; now?: number },
): boolean {
  const seconds = Number(input.timestamp);
  if (!Number.isInteger(seconds)) {
    return false;
  }
  const skew = Math.abs(Math.floor((input.now ?? Date.now()) / 1000) - seconds);
  if (skew > ENTRY_SIGNATURE_WINDOW_SECONDS) {
    return false;
  }
  if (!/^[0-9a-f]{64}$/.test(input.signature)) {
    return false;
  }
  const expected = Buffer.from(signEntryRequest(secret, input), "hex");
  const actual = Buffer.from(input.signature, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
