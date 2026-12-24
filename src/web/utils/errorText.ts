// What went wrong, in words for the user, by the code the local service gives (clear Chinese messages for the
// import failures). Said where an import fails, and where 找联系 does.
import { ApiClientError } from '../api/client';

const CODE_MESSAGES: Partial<Record<string, string>> = {
  EMPTY_OR_SCANNED_PDF: '这个 PDF 没有可用的文字层（可能是扫描件）。v1 暂不做 OCR，请换一份带文字的 PDF，或粘贴 arXiv 链接导入。',
  INVALID_IDENTIFIER: '没认出这个标识。请粘贴 arXiv 链接（如 https://arxiv.org/abs/2205.14135）、arXiv 编号（如 2205.14135）或 DOI（如 10.48550/arXiv.2205.14135）。',
  NOT_ON_ARXIV: '这个 DOI 没有找到 arXiv 版本或公开 PDF。可以先下载论文 PDF，再拖进来导入。',
  UNSUPPORTED_FORMAT: '只支持导入 PDF 文件。',
  FETCH_FAILED: '下载论文失败，请检查网络后重试。',
  NO_MODEL_CONFIGURED: '还没有可用的模型。先装好并登录 Claude Code 或 Codex，或在「设置」里连接 OpenRouter、填写 API Key。',
  MODEL_ERROR: '模型调用失败，请稍后重试，或在「设置」里换一个模型。',
  INVALID_MODEL_JSON: '模型返回的内容格式不对，请重试。',
  BUSY: '正在备份或恢复，或者有拆解、回答还在进行。等它做完再试一次。',
  BACKUP_DAMAGED: '这份备份缺了文件或已经损坏，没法恢复。可以换一份备份。',
  RESTORING: '正在恢复备份，这一步没有保存。恢复完成后窗口会重新打开。',
};

/** How much of the reason a failed model call gave is shown under the advice. */
export const MODEL_REASON_MAX = 240;

export function describeError(e: unknown): string {
  const code = e instanceof ApiClientError ? e.code : (e as { code?: unknown } | null)?.code;
  const message = e instanceof Error ? e.message : typeof (e as { message?: unknown } | null)?.message === 'string' ? (e as { message: string }).message : String(e);
  const text = typeof code === 'string' ? CODE_MESSAGES[code] : undefined;
  if (!text) return message;
  // A failed model call says why on a line of its own: "try another model" does not help when the cause is, say,
  // a sign-in that ran out or a model the account may not use.
  const reason = message.trim();
  if (code !== 'MODEL_ERROR' || !reason) return text;
  return `${text}\n原因：${reason.length > MODEL_REASON_MAX ? `${reason.slice(0, MODEL_REASON_MAX)}…` : reason}`;
}
